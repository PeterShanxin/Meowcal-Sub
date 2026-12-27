use crate::capture_target::CaptureMonitor;
use serde::{Deserialize, Serialize};

/// Configuration for the subtitle overlay appearance
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayConfig {
    /// Font size for the translated text (in pixels)
    pub font_size: u32,

    /// Font family (e.g., "Segoe UI", "Arial", "Microsoft YaHei")
    pub font_family: String,

    /// Text color as CSS color (e.g., "#FFFFFF", "white", "rgb(255,255,255)")
    pub text_color: String,

    /// Background color as CSS color with alpha (e.g., "rgba(0,0,0,0.7)")
    pub background_color: String,

    /// How much to offset the overlay below the capture region (in pixels)
    pub offset_y: i32,

    /// Maximum width of the overlay (in pixels, 0 = match capture region)
    pub max_width: u32,

    /// Whether to show the diagnostics overlay (debug info panel)
    pub show_diagnostics: bool,

    pub subtitle_plate: PlatePreferences,

    pub light_background: bool,

    /// Subtitle plate opacity in percent, 0-100; the text stays opaque.
    pub plate_opacity: u8,

    /// Where a subtitle plate starts out until the user drags it.
    #[serde(deserialize_with = "crate::config::known_value::or_default")]
    pub plate_initial_position: PlatePosition,

    pub show_in_screen_capture: bool,

    #[serde(flatten, default)]
    pub unmodelled: serde_json::Map<String, serde_json::Value>,
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            font_size: 28,
            font_family: "Segoe UI".to_string(),
            text_color: "#FFFFFF".to_string(), // White text
            background_color: "rgba(0, 0, 0, 0.75)".to_string(), // Semi-transparent black
            offset_y: 10,                      // 10px below capture region
            max_width: 0,                      // Match capture region width
            show_diagnostics: false,           // Off by default
            subtitle_plate: PlatePreferences::default(),
            light_background: false,
            plate_opacity: 78,
            plate_initial_position: PlatePosition::default(),
            show_in_screen_capture: false,
            unmodelled: serde_json::Map::new(),
        }
    }
}

/// Covering the area hides the original subtitles, so it is never the default.
#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PlatePosition {
    #[default]
    Below,
    Above,
    Cover,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SubtitlePin {
    pub monitor: CaptureMonitor,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct PlatePreferences {
    pub pin: Option<SubtitlePin>,
}

impl PlatePreferences {
    pub fn restore(&mut self, monitor: Option<&CaptureMonitor>) {
        self.pin = self
            .pin
            .take()
            .filter(|p| monitor.is_some_and(|m| p.monitor.is_present(std::slice::from_ref(m))));
    }
}

/// Overlay edits only supply the fields owned by the interaction that just ended.
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum OverlayEdit {
    Plate {
        monitor: CaptureMonitor,
        preferences: PlatePreferences,
    },
    FontSize {
        value: u32,
    },
    TextColor {
        value: String,
    },
    LightBackground {
        value: bool,
    },
    PlateOpacity {
        value: u8,
    },
    ScreenCaptureVisibility {
        value: bool,
    },
}

impl OverlayEdit {
    pub fn apply(&self, config: &mut OverlayConfig) {
        match self {
            Self::Plate { preferences, .. } => {
                config.subtitle_plate.pin = preferences.pin.clone();
            }
            Self::FontSize { value } => config.font_size = *value,
            Self::TextColor { value } => config.text_color.clone_from(value),
            Self::LightBackground { value } => config.light_background = *value,
            Self::PlateOpacity { value } => config.plate_opacity = (*value).min(100),
            Self::ScreenCaptureVisibility { value } => config.show_in_screen_capture = *value,
        }
    }

    pub fn validate(&self, monitor: Option<&CaptureMonitor>) -> Result<(), String> {
        if let Self::Plate {
            monitor: expected,
            preferences,
        } = self
        {
            if monitor != Some(expected)
                || preferences
                    .pin
                    .as_ref()
                    .is_some_and(|p| &p.monitor != expected)
            {
                return Err(crate::capture_target::TargetError::DisplayChanged.to_string());
            }
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlateSettings {
    pub capture_excluded: bool,
    pub monitor: Option<CaptureMonitor>,
    pub preferences: PlatePreferences,
}

#[tauri::command]
pub async fn get_subtitle_plate(
    state: tauri::State<'_, crate::app_state::AppState>,
    capture: tauri::State<'_, super::window_capture::OverlayCapture>,
) -> Result<PlateSettings, String> {
    state.startup_gate.wait_until_ready().await?;
    Ok(plate_settings(&state, &capture))
}

fn plate_settings(
    state: &crate::app_state::AppState,
    capture: &super::window_capture::OverlayCapture,
) -> PlateSettings {
    let monitor = state.session_anchor().map(|s| s.monitor);
    let mut preferences = crate::sync_utils::lock_or_recover(&state.config)
        .overlay
        .subtitle_plate
        .clone();
    preferences.restore(monitor.as_ref());
    PlateSettings {
        monitor,
        preferences,
        capture_excluded: capture.excluded(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::overlay::window_capture::OverlayCapture;

    #[test]
    fn stream_visibility_is_opt_in_for_old_and_new_configs() {
        let legacy: OverlayConfig = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!legacy.show_in_screen_capture);
        let enabled: OverlayConfig =
            serde_json::from_value(serde_json::json!({"showInScreenCapture": true})).unwrap();
        assert!(enabled.show_in_screen_capture);
        assert_eq!(
            serde_json::to_value(enabled).unwrap()["showInScreenCapture"],
            true
        );
    }

    #[test]
    fn selector_update_only_changes_screen_capture_visibility() {
        let mut config = OverlayConfig {
            font_size: 36,
            light_background: true,
            show_in_screen_capture: true,
            ..OverlayConfig::default()
        };
        let edit: OverlayEdit = serde_json::from_value(serde_json::json!({
            "kind": "screenCaptureVisibility",
            "value": false
        }))
        .unwrap();
        edit.validate(None).unwrap();
        edit.apply(&mut config);
        assert!(!config.show_in_screen_capture);
        assert_eq!(config.font_size, 36);
        assert!(config.light_background);
    }

    #[test]
    fn plate_opacity_defaults_for_old_configs_and_edits_cap_at_full() {
        let legacy: OverlayConfig = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(legacy.plate_opacity, 78);
        let mut config = OverlayConfig::default();
        for (value, stored) in [(40, 40), (0, 0), (180, 100)] {
            let edit: OverlayEdit = serde_json::from_value(serde_json::json!({
                "kind": "plateOpacity",
                "value": value
            }))
            .unwrap();
            edit.apply(&mut config);
            assert_eq!(config.plate_opacity, stored);
        }
        assert_eq!(serde_json::to_value(&config).unwrap()["plateOpacity"], 100);
    }

    #[test]
    fn a_text_color_edit_keeps_the_rest_of_the_style() {
        let mut config = OverlayConfig {
            light_background: true,
            plate_opacity: 20,
            ..OverlayConfig::default()
        };
        let edit: OverlayEdit = serde_json::from_value(serde_json::json!({
            "kind": "textColor",
            "value": "#FFE27A"
        }))
        .unwrap();
        edit.apply(&mut config);
        assert_eq!(config.text_color, "#FFE27A");
        assert!(config.light_background);
        assert_eq!(config.plate_opacity, 20);
    }

    #[test]
    fn plate_read_exposes_the_window_capture_result_without_persisting_it() {
        let state = crate::app_state::AppState::default();
        for excluded in [false, true] {
            let reply = plate_settings(&state, &OverlayCapture::new(excluded));
            let json = serde_json::to_value(reply).unwrap();
            assert_eq!(json["captureExcluded"], excluded);
        }
        let config = crate::sync_utils::lock_or_recover(&state.config);
        let json = serde_json::to_value(&config.overlay).unwrap();
        assert!(json.get("captureExcluded").is_none());
    }
}
