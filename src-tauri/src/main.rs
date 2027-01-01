// =============================================================================
// MAIN.RS - Application Entry Point
// =============================================================================
// What happens when the app launches:
// 1. Set up logging (so we can see debug messages)
// 2. Create the Tauri app with our custom commands
// 3. Set up the system tray icon
// 4. Start the main window
// BROWSER DEV MODE:
// Run with --http-only flag to start only the HTTP server (no Tauri window).
// This allows testing the frontend in a browser.
// =============================================================================

// Tell Rust not to show console window on Windows when running the release build
#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use tauri::{Emitter, Manager};
use tracing::info;

// Import our custom modules
use meowcal_sub::app_state::AppState;
use meowcal_sub::commands;
use meowcal_sub::selector_window;
use meowcal_sub::sync_utils::lock_or_recover;
use meowcal_sub::{http_server, legacy_translate_locally};

// =============================================================================
// MAIN FUNCTION
// =============================================================================

fn main() {
    // Check for --http-only flag (browser dev mode)
    let args: Vec<String> = std::env::args().collect();
    let http_only_mode = args.iter().any(|arg| arg == "--http-only");
    let mut context = tauri::generate_context!();
    if cfg!(any(feature = "store", feature = "portable")) {
        context.config_mut().identifier = meowcal_sub::app_profile::AppProfile::current()
            .identifier()
            .into();
    }
    // --- Step 1: Set up logging ---
    let log_identifier = if http_only_mode {
        meowcal_sub::app_profile::AppProfile::current().identifier()
    } else {
        &context.config().identifier
    };
    meowcal_sub::app_logging::init(http_only_mode, log_identifier);

    info!("🐱 Meowcal Sub starting up...");

    // If --http-only flag is set, run only the HTTP server
    if http_only_mode {
        info!("🌐 Running in HTTP-only mode (browser dev mode)");
        run_http_only_mode();
        return;
    }

    // --- Step 2: Build and run the Tauri app ---
    let (send_config, startup_config) =
        std::sync::mpsc::sync_channel::<Result<meowcal_sub::config::AppConfig, String>>(1);
    // First, so that a second start exits before anything else sets up. Each
    // distribution has its own identifier and data, so each may run once.
    let builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _, _| {
            meowcal_sub::main_window::second_start(app);
        }));
    #[cfg(not(any(feature = "store", feature = "portable")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    let app = builder
        // Register our custom commands (functions that JavaScript can call)
        .invoke_handler(tauri::generate_handler![
            meowcal_sub::feedback::feedback_preview,
            meowcal_sub::feedback::feedback_overlay_received,
            meowcal_sub::feedback::snapshots::feedback_release,
            meowcal_sub::feedback::outbox::feedback_pending,
            meowcal_sub::feedback::outbox::feedback_withdraw,
            meowcal_sub::feedback_send::feedback_send,
            meowcal_sub::feedback_send::feedback_resume,
            meowcal_sub::runtime_diagnostics::usage::usage_status,
            meowcal_sub::runtime_diagnostics::usage::usage_notice_shown,
            meowcal_sub::runtime_diagnostics::usage::usage_reinvite_shown,
            meowcal_sub::runtime_diagnostics::usage::usage_choose,
            meowcal_sub::runtime_diagnostics::usage::usage_preview,
            meowcal_sub::feedback::attachment::feedback_pick_attachment,
            meowcal_sub::feedback::history::feedback_history_list,
            meowcal_sub::feedback::history::feedback_history_remove,
            meowcal_sub::automatic_profile::automatic_profile,
            meowcal_sub::check_repair::check_repair,
            meowcal_sub::check_repair::wizard_restore_core,
            meowcal_sub::name_cloud::commands::name_cloud_presets,
            meowcal_sub::name_cloud::commands::name_cloud_key_status,
            meowcal_sub::name_cloud::commands::name_cloud_key_save,
            meowcal_sub::name_cloud::commands::name_cloud_key_clear,
            meowcal_sub::name_cloud::commands::name_cloud_check,
            commands::get_settings,
            meowcal_sub::settings_service::save_settings,
            meowcal_sub::display_session::get_translation_shortcut_target,
            meowcal_sub::translation_shortcuts::get_translation_shortcuts,
            meowcal_sub::translation_shortcuts::set_translation_shortcuts,
            meowcal_sub::ui_language::get_system_ui_language,
            meowcal_sub::ui_language::set_ui_language,
            commands::set_capture_region,
            commands::get_capture_region,
            commands::get_display_context,
            commands::close_area_selector,
            commands::get_selector_snapshot,
            meowcal_sub::area_selection::request_area_selection,
            meowcal_sub::area_selection::get_area_selection_request,
            meowcal_sub::area_selection::complete_area_selection,
            meowcal_sub::session_languages::change_translation_languages,
            meowcal_sub::overlay::preparation::prepare_translation,
            meowcal_sub::overlay::preparation::cancel_translation_preparation,
            meowcal_sub::overlay::preparation::fail_translation_preparation,
            meowcal_sub::overlay::preparation::dismiss_preparation_failure,
            commands::start_translation,
            commands::stop_translation,
            commands::is_translation_running,
            meowcal_sub::active_session::get_active_reader,
            commands::get_system_info,
            commands::get_ocr_languages,
            meowcal_sub::language_catalog::get_subtitle_languages,
            meowcal_sub::recognition_packs::install_source_pack,
            meowcal_sub::recognition_packs::get_recognition_packs,
            meowcal_sub::recognition_packs::install_recognition_pack,
            meowcal_sub::recognition_packs::cancel_recognition_pack,
            meowcal_sub::recognition_packs::remove_recognition_pack,
            commands::install_ocr_language,
            commands::list_translation_backends,
            commands::get_translation_diagnostics,
            legacy_translate_locally::open_translate_locally_download,
            legacy_translate_locally::get_translate_locally_download_info,
            legacy_translate_locally::download_translate_locally,
            commands::translate_once,
            // Local translation engine commands
            commands::get_engine_status,
            meowcal_sub::engine_recovery::folder::locate_engine_folder,
            meowcal_sub::engine_recovery::home::repair::repair_engine_folder,
            meowcal_sub::engine_recovery::home::repair::cancel_engine_repair,
            commands::list_engine_models,
            commands::refresh_engine_status,
            commands::prepare_engine,
            commands::make_engine_ready,
            // Overlay commands
            meowcal_sub::overlay::commands::exit_translation,
            meowcal_sub::overlay::display_notice::set_display_notice,
            meowcal_sub::overlay::commands::set_overlay_click_through,
            meowcal_sub::overlay::settings::get_subtitle_plate,
            meowcal_sub::capture_area_commands::get_capture_areas,
            meowcal_sub::capture_area_commands::edit_capture_areas,
            meowcal_sub::capture_area_commands::set_overlay_surfaces,
            // Engine setup wizard commands
            commands::open_engine_wizard,
            meowcal_sub::wizard_window::wizard_existing_engine,
            meowcal_sub::wizard_window::wizard_downloads,
            commands::close_engine_wizard,
            meowcal_sub::window_startup::show_main_after_setup,
            meowcal_sub::window_startup::quit_initial_setup,
            meowcal_sub::main_window::show_main_window,
            meowcal_sub::main_window::quit_app,
            commands::wizard_install_engine,
            commands::wizard_start_service,
            commands::wizard_test_translation,
            // In-app update
            meowcal_sub::update_handoff::prepare_for_update,
            meowcal_sub::update_handoff::finish_update,
            meowcal_sub::update_diagnostics::record_update_check,
            meowcal_sub::settings_service::record_automatic_update_check,
            meowcal_sub::store_updates::check_store_update,
            meowcal_sub::store_updates::open_store_listing,
            meowcal_sub::store_updates::open_store_repair,
            meowcal_sub::portable_updates::check_portable_update,
            meowcal_sub::portable_updates::open_portable_update,
            meowcal_sub::update_check::check_update,
            meowcal_sub::update_mirror::check_mirror_update,
            meowcal_sub::update_download::download_update,
            meowcal_sub::update_download::install_update,
            meowcal_sub::update_download::installed_from_msi,
        ])
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .register_uri_scheme_protocol(selector_window::SNAPSHOT_SCHEME, |ctx, request| {
            selector_window::snapshot_response(
                &ctx.app_handle().state::<AppState>().selector_snapshot,
                request.uri().path(),
            )
        })
        .manage(meowcal_sub::translation_shortcuts::ShortcutRuntime::default())
        .on_page_load(meowcal_sub::window_lifecycle::handle_page_load)
        // Set up the system tray icon
        .setup(move |app| {
            meowcal_sub::overlay::window_focus::setup(app.handle());
            meowcal_sub::overlay::window_capture::configure(app.handle());
            info!("Setting up system tray...");

            let loaded_config = startup_config.recv()?.map_err(std::io::Error::other)?;

            {
                let state = app.state::<AppState>();
                *lock_or_recover(&state.config) = loaded_config.clone();
                let monitors =
                    meowcal_sub::display_monitor::available(app.handle()).unwrap_or_default();
                lock_or_recover(&state.capture).restore(
                    loaded_config.last_capture_region,
                    loaded_config.last_capture_monitor.clone(),
                    loaded_config.last_capture_scale_factor,
                    &monitors,
                );
            }

            meowcal_sub::feedback::outbox::start(app.handle());
            meowcal_sub::update_window_state::take_at_startup(app.handle());
            meowcal_sub::window_lifecycle::restore_and_show_main(
                app.handle(),
                &loaded_config.window_preferences,
            );

            // Create menu items and the tray icon
            meowcal_sub::tray::setup(app)?;
            meowcal_sub::ui_language::apply(app.handle(), loaded_config.ui_language);
            meowcal_sub::translation_shortcuts::setup(
                app.handle(),
                &loaded_config.translation_shortcuts,
            );
            app.state::<AppState>().startup_gate.mark_ready();
            meowcal_sub::runtime_diagnostics::usage::start(app.handle());

            // Home stays loaded in the tray, where WebView timers can be throttled.
            // Sleep between ticks so a resume never replays missed intervals.
            let updates = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                    let _ = updates.emit_to("main", "update-check-tick", ());
                }
            });

            // Overlay liveness listeners: the frontend announces readiness and
            // heartbeats; the timestamps drive bounded recovery in
            // `overlay::liveness`.
            meowcal_sub::overlay::liveness::register_listeners(app.handle());
            meowcal_sub::display_session::watch_topology(
                app.handle().clone(),
                &app.state::<AppState>(),
            );

            if cfg!(feature = "portable") {
                info!("Portable workspace ready");
            }
            Ok(())
        })
        // Keep long-lived windows available from the tray.
        .on_window_event(|window, event| {
            meowcal_sub::window_lifecycle::handle_geometry_event(window, event);
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::ScaleFactorChanged { .. }
                )
            {
                let _ = window.emit("display-context-changed", ());
            }
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == "selector"
                        && window
                            .state::<AppState>()
                            .area_selection
                            .current()
                            .is_some()
                    {
                        api.prevent_close();
                        let app = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(error) =
                                meowcal_sub::area_selection::cancel_from_window(&app).await
                            {
                                tracing::warn!("Failed to cancel area selection: {error}");
                            }
                        });
                    } else {
                        meowcal_sub::window_lifecycle::handle_close_requested(window, api);
                    }
                }
                tauri::WindowEvent::Destroyed if window.label() == "selector" => {
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        meowcal_sub::area_selection::cancel_after_destroy(&app).await;
                    });
                }
                _ => {}
            }
        })
        .build(context)
        .expect("Failed to build Meowcal Sub");

    // Tauri creates its windows before setup. Only disk and Core work may run
    // here: waiting for the event loop on this worker would deadlock setup.
    let handle = app.handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let config = meowcal_sub::engine_recovery::startup_config(&handle);
        let configured = config.is_ok();
        if send_config.send(config).is_ok() && configured {
            meowcal_sub::core_client::preconnect_ocr();
        }
    });

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            meowcal_sub::display_session::stop_topology_watch(&app_handle.state::<AppState>());
            meowcal_sub::window_lifecycle::persist_main_geometry_from_app(app_handle);
            // Stopping the engine can take seconds. A start in that time must
            // open the app, not hand over to a copy that is leaving.
            tauri_plugin_single_instance::destroy(app_handle);
            meowcal_sub::hy_mt_runtime::shutdown_owned();
        }
    });
}

// =============================================================================
// HTTP-ONLY MODE (Browser Dev Mode)
// =============================================================================

/// Run only the HTTP server without Tauri windows.
/// Used for browser-based testing by AI agents.
fn run_http_only_mode() {
    // Refused rather than defaulted: a harness that asked for a free port and
    // silently got 3001 would collide with whatever it was avoiding (#35).
    let port = match meowcal_sub::http_port::browser_port_from_environment() {
        Ok(port) => port,
        Err(error) => {
            eprintln!("❌ {error}");
            std::process::exit(2);
        }
    };

    // Create a tokio runtime for the HTTP server
    let runtime = tokio::runtime::Runtime::new().expect("Failed to create tokio runtime");

    runtime.block_on(async {
        println!();
        println!("╔════════════════════════════════════════════════════════════════╗");
        println!("║         MEOWCAL SUB - BROWSER DEV MODE                         ║");
        println!("╚════════════════════════════════════════════════════════════════╝");
        println!("  HTTP API server on http://127.0.0.1:{port}");
        println!("  Frontend served separately; set MEOWCAL_FRONTEND_PORT to move it.");
        println!("  Set MEOWCAL_HTTP_PORT to move this one. Press Ctrl+C to stop.");
        println!();

        if let Err(e) = http_server::start_server(port).await {
            eprintln!("❌ HTTP server error: {}", e);
        }
    });
}
