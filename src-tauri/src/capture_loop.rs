use crate::app_state::AppState;
use crate::capture;
use crate::capture_target::CaptureSelection;
use crate::config::{AppConfig, CaptureRegion};
use crate::event_payloads::TranslationPayload;
use crate::llm::{ContextCompressionScheduler, LocalEngineContextSummarizer, TranslationManager};
use crate::pipeline_capture::{try_capture, CaptureAttemptResult, CaptureSessionState};
use crate::pipeline_status::SessionStatus;
use crate::session_lifecycle::sleep_until_stopped;
use crate::sync_utils::lock_or_recover;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;
use tracing::{debug, info, warn};

pub(crate) fn launch(
    app: AppHandle,
    state: &AppState,
    selection: CaptureSelection,
    session_id: u64,
    config: AppConfig,
    mut ocr: crate::ocr::ReadingSession,
) {
    let pipeline_clock = Arc::clone(&state.pipeline_clock);
    let scale_factor = selection.monitor.scale_factor;
    crate::runtime_diagnostics::begin(
        session_id,
        &config,
        lock_or_recover(&ocr.status).observation(),
    );
    let AppConfig {
        source_language,
        target_language,
        capture_interval_ms: interval_ms,
        translation: translation_config,
        ..
    } = config;
    crate::core_client::idle::capture_started();
    *lock_or_recover(&state.is_running) = true;
    let recognition_mode = crate::ocr::RecognitionMode::from_config(&translation_config);
    let strictness = translation_config.ocr.validation_strictness;
    let min_chars = strictness.min_significant_chars();
    let eligibility = translation_config.eligibility();
    debug!(?translation_config.ocr, min_significant_chars = min_chars, "OCR settings");

    // Pace capture independently of inference.
    let mut pacer = crate::pipeline_pacing::Pacer::new(interval_ms);

    let translation_config_for_summary = translation_config.clone();

    let (stop_tx, mut stop_rx) = watch::channel(false);

    {
        let mut stop_signal = lock_or_recover(&state.stop_signal);
        *stop_signal = Some(stop_tx);
    }

    info!(
        "✅ Translation started! Interval: {}ms, Target: {}, Text: {:?}",
        interval_ms, target_language, eligibility
    );

    let diagnostics = state.translation_diagnostics.clone();
    let translation_manager = Arc::new(TranslationManager::new(
        translation_config,
        app.clone(),
        diagnostics,
    ));
    let context_generation = Arc::new(AtomicU64::new(0));
    let summarizer_config = translation_config_for_summary.clone();
    let context_compression = Arc::new(ContextCompressionScheduler::new(
        Arc::clone(&translation_manager),
        move || Arc::new(LocalEngineContextSummarizer::new(summarizer_config.clone())),
        Arc::clone(&context_generation),
        translation_config_for_summary.context_summary_cooldown_ms as u64,
    ));

    let app_for_region = app.clone();
    drop(crate::display_session::watch(
        app.clone(),
        selection.clone(),
        session_id,
        stop_rx.clone(),
    ));

    let translation_handle = tokio::spawn(async move {
        let mut activity =
            SessionStatus::new(app.clone(), session_id, stop_rx.clone(), pacer.period());

        info!("Translation loop started");
        #[cfg(target_os = "windows")]
        {
            use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
            if let Err(e) = unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
                warn!("⚠️ Failed to initialize WinRT on worker thread: {}", e);
            }
        }

        ocr.client = ocr.client.for_capture_scale(scale_factor);

        let translator = crate::pipeline_translation::Translator::new(
            app.clone(),
            Arc::clone(&translation_manager),
            Arc::clone(&pipeline_clock),
            session_id,
            source_language.clone(),
            target_language.clone(),
            pacer.period(),
        );
        let translation_workers = translator.start(stop_rx.clone());
        let mut last_capture_region: Option<CaptureRegion> = None;
        let mut notices = crate::pipeline_notices::Notices::new();

        let use_persistent = match capture::init_capture_session(&selection.monitor) {
            Ok(_) => {
                info!("✅ Persistent capture session initialized");
                true
            }
            Err(e) => {
                warn!(
                    "⚠️ Failed to init persistent session, will use per-frame capture: {}",
                    e
                );
                false
            }
        };
        let mut capture_state = CaptureSessionState::new(use_persistent);
        // A region taller than one subtitle also holds scene text, credits and
        // static overlays. See `ocr::BandFilter`.
        let mut band_filter = crate::ocr::BandFilter::new(interval_ms.into());

        loop {
            if *stop_rx.borrow() {
                info!("🛑 Stop signal received, exiting loop");
                break;
            }

            if stop_rx.has_changed().unwrap_or(false) {
                let _ = stop_rx.borrow_and_update();
                if *stop_rx.borrow() {
                    info!("🛑 Stop signal received, exiting loop");
                    break;
                }
            }

            let current_capture_region = {
                let state = app_for_region.state::<AppState>();
                match state
                    .current_capture_selection()
                    .filter(|s| s.monitor == selection.monitor)
                    .and_then(|s| s.physical_local().ok())
                {
                    Some(region) => region,
                    None => break,
                }
            };

            if last_capture_region
                .map(|prev| prev != current_capture_region)
                .unwrap_or(false)
            {
                debug!("Capture region changed, resetting subtitle context");
                translation_manager.reset_context();
                activity.interrupt();
                translator.reset();
                // Keep this monotonic: resetting to 0 can allow old summarization tasks to
                // accidentally validate again once the counter reaches the same value.
                context_generation.fetch_add(1, Ordering::SeqCst);
            }
            last_capture_region = Some(current_capture_region);

            debug!("📸 Capturing region: {:?}", current_capture_region);
            let frame_started = Instant::now();
            let token = pipeline_clock.next_capture(session_id);
            let region_generation = pipeline_clock.translation_generation();
            let capture_started = Instant::now();
            let captured_at = std::time::SystemTime::now();
            let capture_result = match try_capture(
                token,
                &current_capture_region,
                &selection.monitor,
                &mut capture_state,
                &app,
            ) {
                CaptureAttemptResult::Success(result) => result,
                CaptureAttemptResult::RetryAfterDelay => {
                    activity.interrupt();
                    sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                    continue;
                }
                CaptureAttemptResult::DisplayChanged => {
                    let state = app.state::<AppState>();
                    crate::display_session::invalidate(&app, &state, session_id);
                    break;
                }
            };
            let capture_ms = capture_started.elapsed().as_millis() as u64;
            #[cfg(feature = "ocr-reader-eval")]
            if std::env::var_os("MEOWCAL_EVAL_TRACE").is_some()
                && !crate::reader_eval::visible(&capture_result)
            {
                crate::reader_eval::read(
                    token.capture_id,
                    captured_at,
                    capture_started.elapsed(),
                    None,
                    &capture_result,
                );
                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            }

            if *stop_rx.borrow() {
                info!("🛑 Stop signal received, aborting current frame");
                break;
            }
            if !pipeline_clock.is_current(token) {
                info!(
                    session_id,
                    capture_id = token.capture_id,
                    "Stale capture, before OCR"
                );
                continue;
            }

            let ocr_started = Instant::now();
            let frame_data = &capture_result.data;
            let (frame_width, frame_height) = (capture_result.width, capture_result.height);
            let Some(ocr_result) = crate::session_lifecycle::until_stopped(
                crate::diagnostic_artifacts::capture(
                    session_id,
                    token.capture_id,
                    &capture_result,
                    recognition_mode.recognize(&ocr.client, frame_data, frame_width, frame_height),
                ),
                &mut stop_rx,
            )
            .await
            else {
                break;
            };
            let ocr_result = match ocr_result {
                Ok(result) => result,
                Err((error, what)) => {
                    warn!("⚠️ {}: {}", what, error);
                    match ocr.recover(&error, scale_factor).await {
                        Some(reader) => {
                            crate::runtime_diagnostics::reader_changed(
                                session_id,
                                &reader.observation(),
                            );
                            let _ = app.emit(
                                "session-reader-changed",
                                serde_json::json!({"sessionId":session_id,
                                "sourceLanguage":source_language, "recognition":reader}),
                            );
                            activity.interrupt();
                        }
                        None => activity.recognition_failed(token),
                    }
                    sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                    continue;
                }
            };
            let ocr_ms = ocr_started.elapsed().as_millis() as u64;
            #[cfg(feature = "ocr-reader-eval")]
            crate::reader_eval::read(
                token.capture_id,
                captured_at,
                capture_started.elapsed(),
                Some(&ocr_result.text),
                &capture_result,
            );
            let sample_ms = pacer.observed_interval(frame_started).as_millis() as u64;
            let previous_period = pacer.period();
            pacer.observe_work(frame_started.elapsed());
            if pacer.period() != previous_period {
                debug!(
                    session_id,
                    period_ms = pacer.period().as_millis() as u64,
                    capture_ms,
                    ocr_ms,
                    "pipeline_sampling_calibrated"
                );
            }

            if *stop_rx.borrow() || !pipeline_clock.is_current(token) {
                info!(
                    session_id,
                    capture_id = token.capture_id,
                    "Stale capture, after OCR"
                );
                if *stop_rx.borrow() {
                    break;
                }
                continue;
            }
            activity.observe(token, !ocr_result.is_empty());
            let observed_text = ocr_result.text.trim().to_string();
            let ocr_result =
                band_filter.apply_captured(ocr_result, eligibility, frame_started, captured_at);
            let current_text = if ocr_result.is_empty() {
                observed_text
            } else {
                ocr_result.text.trim().to_string()
            };
            let rejection = crate::ocr_gate::classify(&current_text, min_chars, eligibility);
            let admitted = translator.observe(
                crate::pipeline_translation::Frame {
                    token,
                    region_generation,
                    text: current_text.clone(),
                    context_prompt: translation_manager.get_context_prompt(),
                    started: frame_started,
                    capture_ms,
                    ocr_ms,
                    sample_ms,
                },
                !ocr_result.is_empty() && rejection.is_none(),
            );

            if ocr_result.is_empty() {
                debug!(
                    session_id,
                    capture_id = token.capture_id,
                    reason = band_filter.skip_reason(),
                    "Subtitle band skipped"
                );
                let held = band_filter.held_lines();
                let busy = translator.is_busy();
                if let Some(quiet) = notices.quiet_region(session_id, token.capture_id, held, busy)
                {
                    translator.emit_if_idle(quiet);
                }

                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            }

            notices.saw_text();

            if let Some(rejection) = rejection {
                crate::pipeline_ocr::log_rejection(token, rejection, &current_text, min_chars);
                let busy = translator.is_busy();
                if let Some(notice) =
                    notices.unreadable_source(session_id, token.capture_id, rejection, busy)
                {
                    translator.emit_if_idle(notice);
                }
                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            }

            translation_manager.record_ocr_line(&current_text);
            if !admitted {
                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            }
            notices.translated();
            context_generation.fetch_add(1, Ordering::SeqCst);
            info!("📝 OCR detected ({} chars)", current_text.chars().count());
            // Check if context needs compression (async, don't block).
            // Scheduling, cooldown, stability delay, retries, and
            // restore/cap semantics live in `ContextCompressionScheduler`.
            let now_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            context_compression.schedule_if_needed(now_ms, stop_rx.clone());

            sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
        }

        translation_workers.stop().await;
        if pipeline_clock.is_session_current(session_id) {
            let stopped_token = pipeline_clock.next_capture(session_id);
            let mut stopped = TranslationPayload::stopped(session_id, stopped_token.capture_id);
            stopped.update_id = pipeline_clock.next_update();
            let _ = app.emit("translation-update", stopped);
        }

        crate::runtime_diagnostics::end(session_id);
        info!("Translation loop ended");
    });

    state.session_lifecycle.monitor(translation_handle);
}
