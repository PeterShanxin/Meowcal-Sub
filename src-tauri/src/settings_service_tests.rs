use super::*;
use crate::capture_target::CaptureMonitor;
use crate::config::CaptureRegion;

#[test]
fn background_update_clock_leaves_engine_preferences_and_newer_settings_intact() {
    let mut live = AppConfig::default();
    live.translation.local_engine.cpu_only = true;
    set_last_update_check(&mut live, 12345);

    assert!(live.translation.local_engine.cpu_only);
    assert_eq!(live.unmodelled[LAST_UPDATE_CHECK], 12345);

    // A settings save from a webview that started before the check must not
    // clear the app-owned clock.
    let mut stale = AppConfig::default();
    set_last_update_check(&mut stale, 100);
    let merged = merge_app_owned_state(stale, None, None, &live, false, &[]);
    assert_eq!(merged.unmodelled[LAST_UPDATE_CHECK], 12345);
}

fn selected(region: CaptureRegion) -> CaptureSelection {
    CaptureSelection::new(
        region,
        CaptureMonitor {
            device_id: "internal".into(),
            bounds: CaptureRegion::new(-3120, 0, 3120, 2080),
            scale_factor: 1.5,
        },
    )
    .unwrap()
}

use crate::engine_config::ManagedLocalRuntimeConfig;

fn installed_engine() -> AppConfig {
    let mut config = AppConfig::default();
    config.translation.local_engine.model = Some("HY-MT1.5-1.8B-Q4_K_M".to_string());
    config.translation.local_engine.endpoint_url = Some("http://127.0.0.1:11436".to_string());
    config.translation.local_engine.managed_runtime = Some(ManagedLocalRuntimeConfig {
        kind: "hy-mt".to_string(),
        executable_path: r"D:\engine\llama-server.exe".to_string(),
        model_path: r"D:\engine\model.gguf".to_string(),
        port: 11436,
    });
    config
}

fn preferences(width: u32) -> WindowPreferences {
    WindowPreferences {
        width: Some(width),
        height: Some(600),
        x: Some(10),
        y: Some(20),
        scale_factor: Some(1.0),
        is_maximized: false,
    }
}

/// The settings form has no region picker; the region comes from the selector
/// and has to survive an unrelated settings save.
#[test]
fn the_live_region_monitor_and_scale_replace_whatever_was_submitted() {
    let submitted = AppConfig {
        last_capture_region: Some(CaptureRegion::new(0, 0, 1, 1)),
        last_capture_scale_factor: Some(9.0),
        last_capture_monitor: Some(CaptureMonitor {
            device_id: "external".into(),
            bounds: CaptureRegion::new(0, 0, 2560, 1440),
            scale_factor: 1.25,
        }),
        ..AppConfig::default()
    };
    let region = CaptureRegion::new(10, 20, 640, 100);

    let merged = merge_app_owned_state(
        submitted,
        Some(&selected(region)),
        None,
        &AppConfig::default(),
        false,
        &[],
    );

    assert_eq!(merged.last_capture_region, Some(region));
    assert_eq!(merged.last_capture_scale_factor, Some(1.5));
    assert_eq!(merged.last_capture_monitor, Some(selected(region).monitor));
}

#[test]
fn no_selected_region_clears_the_stored_one() {
    let submitted = AppConfig {
        last_capture_region: Some(CaptureRegion::new(0, 0, 1, 1)),
        last_capture_monitor: Some(selected(CaptureRegion::new(0, 0, 1, 1)).monitor),
        ..AppConfig::default()
    };

    let merged = merge_app_owned_state(submitted, None, None, &AppConfig::default(), false, &[]);

    assert_eq!(merged.last_capture_region, None);
    assert_eq!(merged.last_capture_monitor, None);
    assert_eq!(merged.last_capture_scale_factor, None);
}

#[test]
fn measured_window_geometry_replaces_the_submitted_geometry() {
    let submitted = AppConfig {
        window_preferences: preferences(100),
        ..AppConfig::default()
    };

    let merged = merge_app_owned_state(
        submitted,
        None,
        Some(preferences(1280)),
        &AppConfig::default(),
        false,
        &[],
    );

    assert_eq!(merged.window_preferences.width, Some(1280));
}

/// Without a main window there is nothing to measure, so the submitted
/// geometry is left alone rather than being blanked.
#[test]
fn geometry_is_left_alone_when_there_is_no_window_to_measure() {
    let submitted = AppConfig {
        window_preferences: preferences(100),
        ..AppConfig::default()
    };

    let merged = merge_app_owned_state(submitted, None, None, &AppConfig::default(), false, &[]);

    assert_eq!(merged.window_preferences.width, Some(100));
}

/// The engine registration is app-owned. A settings form that does not know
/// about it must not be able to erase a working install (#69).
#[test]
fn an_installed_engine_survives_settings_that_do_not_mention_it() {
    let mut live = installed_engine();
    live.translation.local_engine.engine_cache_root = Some(r"D:\Meowcal".into());
    let mut stale = AppConfig::default();
    stale.translation.local_engine.engine_cache_root = Some(r"E:\Meowcal".into());

    let merged = merge_app_owned_state(stale, None, None, &live, false, &[]);

    assert_eq!(
        merged.translation.local_engine.model,
        live.translation.local_engine.model
    );
    assert_eq!(
        merged.translation.local_engine.endpoint_url,
        live.translation.local_engine.endpoint_url
    );
    assert!(merged.translation.local_engine.managed_runtime.is_some());
    assert_eq!(
        merged.translation.local_engine.engine_cache_root,
        live.translation.local_engine.engine_cache_root
    );
}

#[test]
fn user_editable_settings_still_come_from_the_submitted_config() {
    let submitted = AppConfig {
        target_language: "ja-JP".to_string(),
        capture_interval_ms: 1234,
        ..AppConfig::default()
    };

    let merged = merge_app_owned_state(submitted, None, None, &installed_engine(), false, &[]);

    assert_eq!(merged.target_language, "ja-JP");
    assert_eq!(merged.capture_interval_ms, 1234);
}

#[test]
fn a_settings_save_cannot_bring_the_tray_explanation_back() {
    let live = AppConfig {
        tray_explained: true,
        ..AppConfig::default()
    };
    let merged = merge_app_owned_state(AppConfig::default(), None, None, &live, false, &[]);
    assert!(merged.tray_explained);
}

#[test]
fn stale_window_settings_cannot_replace_the_live_interface_language() {
    use crate::ui_language::UiLanguage;
    let live = AppConfig {
        ui_language: UiLanguage::SimplifiedChinese,
        ..AppConfig::default()
    };
    let submitted = AppConfig {
        ui_language: UiLanguage::English,
        target_language: "ja-JP".into(),
        ..AppConfig::default()
    };
    let merged = merge_app_owned_state(submitted, None, None, &live, false, &[]);
    assert_eq!(merged.ui_language, UiLanguage::SimplifiedChinese);
    assert_eq!(merged.target_language, "ja-JP");
}

#[test]
fn stale_home_save_preserves_the_plate_and_overlay_edits_preserve_home_settings() {
    use crate::overlay::settings::OverlayEdit;
    let mut live = installed_engine();
    let monitor = selected(CaptureRegion::new(50, 50, 200, 50)).monitor;
    let preferences = serde_json::json!({"pin": {"monitor": monitor, "x": 50, "y": 75}});
    let edit: OverlayEdit = serde_json::from_value(serde_json::json!({
        "kind": "plate", "monitor": monitor, "preferences": preferences
    }))
    .unwrap();
    assert!(edit.validate(None).is_err());
    edit.validate(Some(&monitor)).unwrap();
    live.overlay.font_size = 36;
    edit.apply(&mut live.overlay);
    assert_eq!(live.overlay.font_size, 36);
    assert!(live.translation.local_engine.managed_runtime.is_some());
    let merged = merge_app_owned_state(AppConfig::default(), None, None, &live, false, &[]);
    assert_eq!(
        serde_json::to_value(merged.overlay.subtitle_plate).unwrap(),
        preferences
    );
}

#[test]
fn an_unrelated_home_save_cannot_revert_a_pair_written_by_the_island() {
    let live = AppConfig {
        source_language: "ja-JP".into(),
        target_language: "de-DE".into(),
        ..AppConfig::default()
    };
    let stale = AppConfig {
        source_language: "fr-FR".into(),
        target_language: "en-US".into(),
        capture_interval_ms: 350,
        ..AppConfig::default()
    };
    let merged = merge_app_owned_state(stale, None, None, &live, true, &[]);
    assert_eq!(merged.source_language, live.source_language);
    assert_eq!(merged.target_language, live.target_language);
    assert_eq!(merged.capture_interval_ms, 350);
}

#[test]
fn an_explicit_home_edit_racing_start_must_write_its_pair_or_report_failure() {
    let live = AppConfig::default();
    let submitted = AppConfig {
        source_language: "fr-FR".into(),
        ..live.clone()
    };
    assert!(home_pair_policy(&submitted, &live, true, Some(false)).is_err());
    assert!(!home_pair_policy(&submitted, &live, false, Some(false)).unwrap());
    assert!(home_pair_policy(&submitted, &live, true, Some(true)).unwrap());
    assert!(home_pair_policy(&live, &live, true, Some(false)).unwrap());
    crate::language_catalog::fixture();
    let aliases = AppConfig {
        source_language: "en".into(),
        target_language: "zh-Hans".into(),
        ..live.clone()
    };
    assert!(home_pair_policy(&aliases, &live, true, Some(false)).unwrap());
}

#[test]
fn unrelated_home_save_keeps_other_windows_edits_on_disk() {
    check_interleaved_saves(&[], 36);
}

#[test]
fn pending_home_font_size_and_island_opacity_both_survive_on_disk() {
    check_interleaved_saves(&[HomeOverlayField::FontSize], 42);
}

fn check_interleaved_saves(fields: &[HomeOverlayField], expected_size: u32) {
    use crate::config_save::{save_to, update_live, Provenance};
    use crate::config_store::{read_from, LoadOutcome};
    use crate::logging_settings::LogLevel;
    use crate::overlay::settings::OverlayEdit;
    let dir = std::env::temp_dir().join(format!("meowcal-settings-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("config.json");
    let persist = |config: &AppConfig| save_to(&path, config, Provenance::Authoritative);
    let live = std::sync::Mutex::new(AppConfig::default());
    let mut home = live.lock().unwrap().clone();
    if !fields.is_empty() {
        home.overlay.font_size = expected_size;
    }
    for edit in [
        OverlayEdit::PlateOpacity { value: 40 },
        OverlayEdit::FontSize { value: 36 },
        OverlayEdit::TextColor {
            value: "#FFE27A".into(),
        },
        OverlayEdit::LightBackground { value: true },
        OverlayEdit::ScreenCaptureVisibility { value: true },
    ] {
        update_live(&live, |config| edit.apply(&mut config.overlay), persist).unwrap();
    }
    home.logging.level = LogLevel::Verbose;
    update_live(
        &live,
        |config| {
            *config = merge_app_owned_state(home, None, None, config, true, fields);
        },
        persist,
    )
    .unwrap();
    let LoadOutcome::Loaded(saved) = read_from(&path) else {
        panic!("expected saved settings")
    };
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(saved.logging.level, LogLevel::Verbose);
    assert_eq!(saved.overlay.plate_opacity, 40);
    assert_eq!(saved.overlay.font_size, expected_size);
    assert_eq!(saved.overlay.text_color, "#FFE27A");
    assert!(saved.overlay.light_background);
    assert!(saved.overlay.show_in_screen_capture);
}
