//! The overlay's view of the session's subtitle areas, and its edits to them.
//!
//! `AppState::areas` is the one copy. The overlay sends an edit, gets the new
//! snapshot back, and every window hears `capture-areas-changed`. The capture
//! loop reads the same set on its next tick.

use crate::app_state::AppState;
use crate::capture_areas::{AreaError, AreaId, AreasSnapshot};
use crate::capture_target::CaptureSelection;
use crate::config::CaptureRegion;
use crate::saved_areas::SavedAreas;
use crate::sync_utils::lock_or_recover;
use serde::{Deserialize, Serialize};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tracing::warn;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AreaEdit {
    Add {
        region: CaptureRegion,
    },
    Adjust {
        id: AreaId,
        region: CaptureRegion,
    },
    Redraw {
        id: AreaId,
        region: CaptureRegion,
    },
    Remove {
        id: AreaId,
    },
    /// Show plate `from`'s areas on plate `into`.
    Merge {
        from: u32,
        into: u32,
    },
    Split {
        plate: u32,
    },
    Pin {
        plate: u32,
        x: i32,
        y: i32,
    },
    Unpin {
        plate: u32,
    },
    /// Do not find subtitles at this spot again in this session.
    IgnoreSpot {
        region: CaptureRegion,
    },
    AutoFind {
        on: bool,
    },
}

/// Something Meowcal noticed that the user may want to act on. The island
/// shows it without taking focus.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AreaSuggestion {
    /// The user deleted an area that Meowcal had found again.
    RepeatedDelete { region: CaptureRegion },
    /// An area the user drew has shown no subtitles for a long time.
    QuietArea { id: AreaId },
    /// The subtitles the user's only area no longer has are at `region`.
    /// `read` is false when that area never had one.
    MovedArea {
        id: AreaId,
        region: CaptureRegion,
        read: bool,
    },
}

pub(crate) fn suggest(app: &AppHandle, suggestion: AreaSuggestion) {
    #[derive(Clone, Serialize)]
    struct Prompt {
        #[serde(rename = "sessionId")]
        session_id: u64,
        #[serde(flatten)]
        suggestion: AreaSuggestion,
    }
    let prompt = Prompt {
        session_id: app.state::<AppState>().pipeline_clock.current_session(),
        suggestion,
    };
    if let Err(error) = app.emit_to("overlay", "capture-area-suggestion", prompt) {
        warn!(%error, "Could not send the area suggestion");
    }
}

/// Take back the offer of a new place, once the user turned the alerts off.
pub(crate) fn withdraw(app: &AppHandle) {
    if let Err(error) = app.emit_to("overlay", "moved-area-withdrawn", ()) {
        warn!(%error, "Could not withdraw the area suggestion");
    }
}

/// Tell every window what the areas are now.
pub(crate) fn publish(app: &AppHandle) -> AreasSnapshot {
    let snapshot = lock_or_recover(&app.state::<AppState>().areas).snapshot();
    if let Err(error) = app.emit("capture-areas-changed", &snapshot) {
        warn!(%error, "Could not publish the subtitle areas");
    }
    snapshot
}

/// One island, a tip and a plate per area is all an overlay can show.
const MAX_SURFACES: usize = 16;

#[tauri::command]
pub async fn get_capture_areas(state: State<'_, AppState>) -> Result<AreasSnapshot, String> {
    state.startup_gate.wait_until_ready().await?;
    Ok(lock_or_recover(&state.areas).snapshot())
}

/// The overlay says where its island and plates are. A screen scan skips the
/// text there: it is Meowcal's own, whatever it reads as.
#[tauri::command]
pub fn set_overlay_surfaces(
    state: State<'_, AppState>,
    window: WebviewWindow,
    surfaces: Vec<CaptureRegion>,
) -> Result<(), String> {
    if window.label() != "overlay" {
        return Err("AREA_EDIT_UNAVAILABLE".into());
    }
    let mut surfaces = surfaces;
    surfaces.truncate(MAX_SURFACES);
    *lock_or_recover(&state.overlay_surfaces) = surfaces;
    Ok(())
}

#[tauri::command]
pub async fn edit_capture_areas(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
    edit: AreaEdit,
) -> Result<AreasSnapshot, String> {
    if window.label() != "overlay" {
        return Err("AREA_EDIT_UNAVAILABLE".into());
    }
    let anchor = state
        .session_anchor()
        .ok_or_else(|| "AREA_EDIT_UNAVAILABLE".to_owned())?;
    let suggestion = apply(&state, &anchor, edit, Instant::now()).map_err(|e| e.to_string())?;
    let snapshot = publish(&app);
    if let Some(suggestion) = suggestion {
        suggest(&app, suggestion);
    }
    // The overlay sends a plate's last move as the session closes. Capture
    // has made its final save by then, so this edit is saved here.
    if !state.is_translation_running() {
        remember(&app, &anchor, &snapshot).await;
    }
    Ok(snapshot)
}

fn apply(
    state: &AppState,
    anchor: &CaptureSelection,
    edit: AreaEdit,
    now: Instant,
) -> Result<Option<AreaSuggestion>, AreaError> {
    let inside = |region: CaptureRegion| {
        anchor
            .monitor
            .contains_logical(region)
            .then_some(region)
            .ok_or(AreaError::Invalid)
    };
    let mut areas = lock_or_recover(&state.areas);
    match edit {
        AreaEdit::Add { region } => areas.add_drawn(inside(region)?).map(|_| None),
        AreaEdit::Adjust { id, region } => areas.adjust(id, inside(region)?).map(|()| None),
        AreaEdit::Redraw { id, region } => areas.redraw(id, inside(region)?).map(|()| None),
        AreaEdit::Remove { id } => areas.remove(id, now).map(|removal| {
            removal.repeated.then_some(AreaSuggestion::RepeatedDelete {
                region: removal.region,
            })
        }),
        AreaEdit::Merge { from, into } => areas.merge(from, into).map(|()| None),
        AreaEdit::Split { plate } => areas.split(plate).map(|()| None),
        AreaEdit::Pin { plate, x, y } => areas.pin(plate, Some((x, y))).map(|()| None),
        AreaEdit::Unpin { plate } => areas.pin(plate, None).map(|()| None),
        AreaEdit::IgnoreSpot { region } => {
            areas.ignore_spot(region, now);
            Ok(None)
        }
        AreaEdit::AutoFind { on } => {
            areas.set_auto_find(on);
            Ok(None)
        }
    }
}

/// Keep the session's areas so the next session can use them. A session that
/// has no area leaves the earlier ones in place.
pub(crate) async fn remember(app: &AppHandle, anchor: &CaptureSelection, snapshot: &AreasSnapshot) {
    let Some(saved) = SavedAreas::of_session(&anchor.monitor, snapshot) else {
        return;
    };
    let saver = app.clone();
    let saving = tauri::async_runtime::spawn_blocking(move || {
        let state = saver.state::<AppState>();
        if lock_or_recover(&state.config).last_areas.as_ref() == Some(&saved) {
            return false;
        }
        let (_, written) = crate::config_save::apply_live(
            &state.config,
            |config| config.last_areas = Some(saved.clone()),
            |config| crate::config::save_config(&saver, config),
        );
        if let Err(error) = written {
            warn!(%error, "Could not save the subtitle areas");
        }
        true
    })
    .await;
    match saving {
        // Home offers these areas, and may be open while this is saved.
        Ok(true) => drop(app.emit("display-context-changed", ())),
        Ok(false) => {}
        Err(error) => warn!(%error, "Could not save the subtitle areas"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture_target::CaptureMonitor;

    fn session() -> (AppState, CaptureSelection) {
        let state = AppState::default();
        let anchor = CaptureSelection::whole(CaptureMonitor {
            device_id: "display-1".into(),
            bounds: CaptureRegion::new(0, 0, 2880, 1620),
            scale_factor: 1.5,
        })
        .unwrap();
        state.begin_areas(anchor.clone(), &[], &[], true);
        (state, anchor)
    }

    fn edit(json: serde_json::Value) -> AreaEdit {
        serde_json::from_value(json).expect("the overlay's edit parses")
    }

    #[test]
    fn the_overlays_edits_parse_and_change_the_one_set() {
        let (state, anchor) = session();
        let now = Instant::now();
        let region = serde_json::json!({"x": 300, "y": 900, "width": 1000, "height": 120});
        apply(
            &state,
            &anchor,
            edit(serde_json::json!({"kind": "add", "region": region})),
            now,
        )
        .unwrap();
        apply(
            &state,
            &anchor,
            edit(serde_json::json!({"kind": "add",
                "region": {"x": 300, "y": 40, "width": 1000, "height": 120}})),
            now,
        )
        .unwrap();
        for step in [
            serde_json::json!({"kind": "adjust", "id": 1,
                "region": {"x": 320, "y": 880, "width": 900, "height": 140}}),
            serde_json::json!({"kind": "merge", "from": 2, "into": 1}),
            serde_json::json!({"kind": "pin", "plate": 1, "x": 10, "y": 20}),
            serde_json::json!({"kind": "split", "plate": 1}),
            serde_json::json!({"kind": "unpin", "plate": 1}),
            serde_json::json!({"kind": "autoFind", "on": false}),
            serde_json::json!({"kind": "ignoreSpot", "region": region}),
        ] {
            assert_eq!(apply(&state, &anchor, edit(step), now), Ok(None));
        }
        let snapshot = lock_or_recover(&state.areas).snapshot();
        assert_eq!(
            snapshot.areas[0].region,
            CaptureRegion::new(320, 880, 900, 140)
        );
        assert_ne!(snapshot.areas[0].plate, snapshot.areas[1].plate);
        assert!(snapshot.pins.is_empty() && !snapshot.auto_find);
    }

    #[test]
    fn an_area_outside_the_sessions_monitor_is_refused() {
        let (state, anchor) = session();
        // 2880 physical pixels at 150 % are 1920 logical pixels.
        let outside = serde_json::json!({"kind": "add",
            "region": {"x": 1500, "y": 900, "width": 600, "height": 120}});
        assert_eq!(
            apply(&state, &anchor, edit(outside), Instant::now()),
            Err(AreaError::Invalid)
        );
        assert!(lock_or_recover(&state.areas).areas().is_empty());
    }

    #[test]
    fn deleting_an_area_that_came_back_suggests_ignoring_the_spot() {
        let (state, anchor) = session();
        let now = Instant::now();
        let spot = CaptureRegion::new(300, 900, 1000, 120);
        let first = lock_or_recover(&state.areas)
            .offer_found(spot, "A line", true, now)
            .unwrap();
        let remove = |id| edit(serde_json::json!({"kind": "remove", "id": id}));
        assert_eq!(apply(&state, &anchor, remove(first), now), Ok(None));
        let later = now + std::time::Duration::from_secs(90);
        let second = lock_or_recover(&state.areas)
            .offer_found(spot, "A line", true, later)
            .unwrap();
        assert_eq!(
            apply(&state, &anchor, remove(second), later),
            Ok(Some(AreaSuggestion::RepeatedDelete { region: spot }))
        );
        assert_eq!(
            serde_json::to_value(AreaSuggestion::QuietArea { id: 4 }).unwrap(),
            serde_json::json!({"kind": "quietArea", "id": 4})
        );
    }
}
