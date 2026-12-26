// =============================================================================
// LIB.RS - Module Declarations
// =============================================================================
// This file is the "table of contents" for our Rust code.
// It tells Rust which modules (folders/files) exist in our project.
//
// Think of it like: "Hey Rust, here are all the folders that contain code"
// =============================================================================

// --- Public Modules ---
// These are the main parts of our app, organized by functionality:

/// Shared application state that persists across Tauri commands
pub mod active_session;
pub mod app_state;
pub mod area_selection;

/// The identity and visible name for the current build profile
pub mod app_profile;

/// Where session logs go
pub mod app_logging;
pub mod diagnostic_artifacts;
pub mod feedback;
pub mod feedback_send;
/// The age and size limits of everything saved under the log folder
mod log_retention;
pub mod logging_settings;
pub mod runtime_diagnostics;
pub mod ui_language;

/// Screen capture functionality - takes screenshots of selected areas
pub mod capture;
pub mod capture_area_commands;
pub mod capture_areas;
mod capture_finder;
mod capture_lane;
mod capture_loop;
mod capture_motion;
mod capture_read;
pub mod capture_region;
pub mod capture_scan;
mod capture_scan_bands;
mod capture_seek;
mod capture_shown;
pub mod capture_target;
pub mod display_monitor;
pub mod display_session;
pub mod language_catalog;
mod pipeline_capture;
pub mod recognition_packs;
pub mod session_languages;

/// OCR (Optical Character Recognition) - reads text from images
pub mod ocr;

/// Detects OCR corruption before a line is eligible for translation
pub mod ocr_corruption;

/// Decides which recognised lines are reliable enough to translate
pub mod ocr_gate;

/// Enumerating and installing the Windows OCR language packs
pub mod ocr_language_packs;

pub mod page_text;
/// Subtitle retirement and deduplicated frame diagnostics
pub mod pipeline_notices;
mod pipeline_status;
pub mod subtitle_activity;
pub mod subtitle_queue;
pub mod subtitle_timing;

/// Opens the OCR client a translation session reads frames with
mod pipeline_ocr;

/// LLM (Large Language Model) - translates text using AI
pub mod llm;

/// Session name table: keeps names translated the same way within a session
pub mod names;

/// Optional cloud name detection with the user's own API key
pub mod name_cloud;

/// Overlay window management - shows floating subtitles
pub mod overlay;

pub mod pipeline_deadline;
pub mod pipeline_pacing;
pub mod pipeline_session;
pub mod pipeline_translation;
pub mod session_lifecycle;
pub mod translation_eligibility;
pub mod translation_shortcuts;

/// The capture-area selector window and its desktop-snapshot background
pub mod saved_areas;
pub mod selector_window;

/// Reading and writing the settings the UI edits
pub mod settings_service;
pub mod startup_gate;
pub mod subtitle_eval;

/// App configuration - settings like language preferences
pub mod config;

/// Reading config.json without losing it
pub mod config_store;

pub mod automatic_profile;
pub mod check_repair;
/// Writing config.json without overwriting something better
pub mod config_save;
pub mod core_client;
/// Replacing a Core that is missing or damaged
pub mod core_program;
pub mod engine_config;
pub mod engine_manifest;

/// Finding an engine that is installed but no longer registered
pub mod engine_recovery;
/// Engine readiness orchestration (status / refresh / prepare / make-ready)
pub mod engine_status;
pub mod hy_mt_paths;

/// Tauri commands - functions that JavaScript can call
pub mod commands;
mod event_payloads;

/// HTTP server for browser dev mode
pub mod http_config;
pub mod http_port;
pub mod http_server;
pub mod hy_mt_installer;
pub mod hy_mt_runtime;
pub mod legacy_translate_locally;
pub mod process_lifetime;

/// Synchronization utilities - safe mutex/RwLock handling with poison recovery
pub mod sync_utils;

/// What this machine can do, reported to the setup UI
pub mod system_info;

pub mod portable_updates;
pub mod store_updates;
pub mod update_check;
pub mod update_diagnostics;
/// Resumable download of an in-app update package
pub mod update_download;
/// Quiescing the app so an update installer can replace its files
pub mod update_handoff;
pub mod update_mirror;
pub mod update_window_state;

/// Windows built on first use instead of at launch
pub mod configured_window;
/// Bringing the main window back from the tray or another start
pub mod main_window;
/// System tray icon and menu
pub mod tray;
pub mod window_lifecycle;
pub mod window_startup;
/// Subprocesses that do not flash a console window over playback
pub mod windowless_command;
pub mod wizard_contracts;

/// Showing and hiding the setup wizard window
pub mod wizard_window;

// =============================================================================
// RE-EXPORTS
// =============================================================================
// This makes commonly-used types available at the top level of our crate.
// Instead of: use meowcal_sub::config::AppConfig;
// You can use: use meowcal_sub::AppConfig;

pub use config::AppConfig;
#[cfg(feature = "ocr-reader-eval")]
#[path = "../../evals/ocr-readers/native.rs"]
mod reader_eval;
