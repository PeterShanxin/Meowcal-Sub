//! The session's capture task: one screen capture per tick, read once for
//! every subtitle area, and now and then read whole to find new areas.

use crate::app_state::AppState;
use crate::capture;
use crate::capture_area_commands::{publish, remember};
use crate::capture_areas::AreasSnapshot;
use crate::capture_finder::Finder;
use crate::capture_lane::{follow_areas, Lane, Reading, Tick};
use crate::capture_scan::{crop, union, Shown};
use crate::capture_target::CaptureSelection;
use crate::config::AppConfig;
use crate::event_payloads::TranslationPayload;
use crate::llm::TranslationManager;
use crate::pipeline_capture::{try_capture, CaptureAttemptResult, CaptureSessionState};
use crate::pipeline_status::SessionStatus;
use crate::pipeline_translation::TranslatorSession;
use crate::session_lifecycle::sleep_until_stopped;
use crate::sync_utils::lock_or_recover;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;
use tracing::{debug, info, warn};

/// How long the areas must stay unchanged before they are written to disk.
const REMEMBER_AFTER: Duration = Duration::from_secs(2);

pub(crate) fn launch(
    app: AppHandle,
    state: &AppState,
    selection: CaptureSelection,
    session_id: u64,
    config: AppConfig,
    ocr: crate::ocr::ReadingSession,
    device: Option<windows::Win32::Graphics::Direct3D11::ID3D11Device>,
) {
    let pipeline_clock = Arc::clone(&state.pipeline_clock);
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
    let recognition_mode =
        crate::ocr::RecognitionMode::from_config(&translation_config).reading(&source_language);
    let strictness = translation_config.ocr.validation_strictness;
    let reading = Reading {
        eligibility: translation_config.eligibility(),
        min_chars: strictness.min_significant_chars(),
        interval_ms: interval_ms.into(),
        mode: recognition_mode,
    };
    debug!(?translation_config.ocr, min_significant_chars = reading.min_chars, "OCR settings");

    // Pace capture independently of inference.
    let mut pacer = crate::pipeline_pacing::Pacer::new(interval_ms);
    let (stop_tx, mut stop_rx) = watch::channel(false);
    *lock_or_recover(&state.stop_signal) = Some(stop_tx);

    info!(
        "✅ Translation started! Interval: {}ms, Target: {}, Text: {:?}",
        interval_ms, target_language, reading.eligibility
    );

    let diagnostics = state.translation_diagnostics.clone();
    let name_worker_config = translation_config.clone();
    let translation_manager = Arc::new(TranslationManager::new(
        translation_config,
        app.clone(),
        diagnostics,
    ));
    translation_manager.begin_names(&source_language, &target_language);
    let names = crate::llm::name_worker(
        Arc::clone(&translation_manager),
        &name_worker_config,
        &source_language,
        &target_language,
    )
    .with_cloud_gate(crate::name_cloud::session_gate(&app, &name_worker_config));

    drop(crate::display_session::watch(
        app.clone(),
        selection.clone(),
        session_id,
        stop_rx.clone(),
    ));

    let own_areas = lock_or_recover(&state.areas).session();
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

        let translators = TranslatorSession {
            app: app.clone(),
            manager: Arc::clone(&translation_manager),
            clock: Arc::clone(&pipeline_clock),
            session_id,
            source_language: source_language.clone(),
            target_language,
            interval: pacer.period(),
            turn: Arc::default(),
            shown: Shown::default(),
        };
        let mut finder = Finder::new(&selection.monitor, &source_language, Instant::now());
        let mut reader = crate::capture_read::Reader::new(
            app.clone(),
            ocr,
            &selection,
            session_id,
            source_language,
        );

        let use_persistent = match capture::init_with_device(&selection.monitor, device) {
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
        let whole = selection.physical_local().ok();
        let mut lanes: Vec<Lane> = Vec::new();
        let mut seen: Option<AreasSnapshot> = None;
        let mut remembered = 0u64;
        let mut changed_at = Instant::now();

        'session: loop {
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

            let scan_failure = finder.collect(&app, &translators.shown);
            // A scan read still under way holds this tick's reads up. That wait
            // is not the areas' own work and must not slow their pace.
            let held_up = finder.scan.reading();
            let (snapshot, bound) = {
                let state = app.state::<AppState>();
                let bound = state
                    .session_anchor()
                    .is_some_and(|anchor| anchor.monitor == selection.monitor);
                let snapshot = lock_or_recover(&state.areas).snapshot();
                (snapshot, bound)
            };
            let Some(whole) = whole.filter(|_| bound) else {
                break;
            };
            let frame_started = Instant::now();
            if seen.as_ref().map(|s| s.revision) != Some(snapshot.revision) {
                lanes = follow_areas(
                    lanes,
                    &snapshot,
                    &selection,
                    &translators,
                    &reading,
                    &stop_rx,
                    frame_started,
                )
                .await;
                publish(&app);
                activity.interrupt();
                changed_at = frame_started;
                seen = Some(snapshot.clone());
            } else if remembered != snapshot.revision
                && frame_started.saturating_duration_since(changed_at) >= REMEMBER_AFTER
            {
                remembered = snapshot.revision;
                remember(&app, &selection, &snapshot).await;
            }

            let looks = finder.plan(&app, &lanes, &snapshot, frame_started);
            let token = pipeline_clock.next_capture(session_id);
            let region_generation = pipeline_clock.translation_generation();
            // With areas open, their own reads meet the same failure and
            // recover from it; before the first area only the scan reads.
            if let Some(error) = scan_failure.filter(|_| lanes.is_empty()) {
                match reader.failed(&error).await {
                    crate::capture_read::Read::Recovered => activity.interrupt(),
                    _ => activity.recognition_failed(token),
                }
            }
            let target = if looks.whole {
                Some(whole)
            } else {
                union(lanes.iter().map(|lane| lane.physical))
            };
            let Some(target) = target else {
                // No area yet and no scan due: there is nothing to read.
                activity.observe(token, false);
                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            };

            debug!("📸 Capturing region: {:?}", target);
            let capture_started = Instant::now();
            let captured_at = std::time::SystemTime::now();
            let frame =
                match try_capture(token, &target, &selection.monitor, &mut capture_state, &app) {
                    CaptureAttemptResult::Success(result) => result,
                    CaptureAttemptResult::RetryAfterDelay => {
                        lanes.iter_mut().for_each(Lane::forget_readings);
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

            let sample_ms = pacer.observed_interval(frame_started).as_millis() as u64;
            let mut saw_text = false;
            let mut read_failed = false;
            // The next read comes sooner when an area needs a second look at
            // new text, or is about to clear the line it shows.
            let mut confirming = false;
            let mut quiet: Option<Duration> = None;
            // Capture and recognition are the work the pace follows; what
            // the lines then go through is not.
            let mut work = Duration::ZERO;
            for (index, lane) in lanes.iter_mut().enumerate() {
                // Each area's line is traced under its own capture identity.
                let token = if index == 0 {
                    token
                } else {
                    pipeline_clock.next_capture(session_id)
                };
                let Some(cut) = crop(&frame, (target.x, target.y), lane.physical) else {
                    continue;
                };
                let ocr_started = Instant::now();
                let read = reader
                    .read(
                        lane.readings(),
                        &cut,
                        token,
                        captured_at,
                        capture_started,
                        &mut stop_rx,
                    )
                    .await;
                let result = match read {
                    crate::capture_read::Read::Stopped => break 'session,
                    crate::capture_read::Read::Skipped => continue,
                    crate::capture_read::Read::Recovered => {
                        activity.interrupt();
                        read_failed = true;
                        break;
                    }
                    crate::capture_read::Read::Failed => {
                        activity.recognition_failed(token);
                        read_failed = true;
                        break;
                    }
                    crate::capture_read::Read::Text(result) => result,
                };
                work = frame_started.elapsed();
                if *stop_rx.borrow() {
                    break 'session;
                }
                if !pipeline_clock.is_current(token) {
                    info!(
                        session_id,
                        capture_id = token.capture_id,
                        "Stale capture, after OCR"
                    );
                    read_failed = true;
                    break;
                }
                let observed = lane.observe(
                    result,
                    &Tick {
                        token,
                        region_generation,
                        started: frame_started,
                        captured_at,
                        capture_ms,
                        ocr_ms: ocr_started.elapsed().as_millis() as u64,
                        sample_ms,
                    },
                    &reading,
                    &translation_manager,
                );
                saw_text |= observed.saw_text;
                confirming |= observed.confirming;
                quiet = [quiet, observed.quiet].into_iter().flatten().min();
                if let Some(line) = observed.new_line {
                    names.line_added(&line, &stop_rx);
                }
            }
            if read_failed {
                sleep_until_stopped(pacer.remaining_for(frame_started), &mut stop_rx).await;
                continue;
            }
            if !lanes.is_empty() && !held_up {
                let previous_period = pacer.period();
                pacer.observe_work(work);
                if pacer.period() != previous_period {
                    debug!(
                        session_id,
                        period_ms = pacer.period().as_millis() as u64,
                        capture_ms,
                        areas = lanes.len(),
                        "pipeline_sampling_calibrated"
                    );
                }
            }
            activity.observe(token, saw_text);

            let now = Instant::now();
            finder.look(&app, looks.whole.then_some(&frame), &lanes, now);
            crate::capture_lane::settle(&app, &mut lanes, &finder.motion, now);
            if looks.scan {
                finder.scan.start(
                    &frame,
                    &reader.session().client,
                    recognition_mode,
                    lanes.len(),
                    now,
                );
            }

            let wait = pacer.after_observation(frame_started, confirming, quiet);
            sleep_until_stopped(wait, &mut stop_rx).await;
        }

        for lane in lanes {
            lane.close().await;
        }
        // An edit made after the last tick is still this session's, unless a
        // replacement session has begun the set anew.
        let last = {
            let state = app.state::<AppState>();
            let areas = lock_or_recover(&state.areas);
            (areas.session() == own_areas).then(|| areas.snapshot())
        };
        if let Some(snapshot) = last.or(seen).filter(|last| last.revision != remembered) {
            remember(&app, &selection, &snapshot).await;
        }
        if pipeline_clock.is_session_current(session_id) {
            let stopped_token = pipeline_clock.next_capture(session_id);
            let mut stopped = TranslationPayload::stopped(session_id, stopped_token.capture_id);
            pipeline_clock.send_update(|update| {
                stopped.update_id = update;
                let _ = app.emit("translation-update", stopped);
            });
        }

        crate::runtime_diagnostics::end(session_id);
        info!("Translation loop ended");
    });

    state.session_lifecycle.monitor(translation_handle);
}
