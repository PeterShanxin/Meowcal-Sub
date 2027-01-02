use super::*;
use crate::subtitle_queue::{Display, LineOutcome, Missed, QueueStats};
use tauri::Emitter;

impl Translator {
    /// Adds what became of the settled lines to the session's record, in memory.
    fn report_lines(&self, queue: &mut SubtitleQueue<TranslationPayload>) {
        if let Some(counts) = queue.take_lines() {
            crate::runtime_diagnostics::lines(self.session_id, counts);
        }
    }

    /// The workers have stopped, so a line still waiting was cancelled.
    pub(crate) fn finish_lines(&self) {
        let mut queue = lock_or_recover(&self.queue);
        queue.reset();
        self.report_lines(&mut queue);
    }

    /// Notices cannot race a newly displayed line or spend a queued cue's
    /// ordering position. All display events receive their own sequence.
    pub(crate) fn emit_if_idle(&self, mut payload: TranslationPayload) {
        let queue = lock_or_recover(&self.queue);
        if queue.is_busy() || !self.clock.is_session_current(self.session_id) {
            return;
        }
        payload.area_id = Some(self.area);
        let sent = self.clock.send_update(|update| {
            payload.update_id = update;
            self.app.emit("translation-update", payload)
        });
        if let Err(error) = sent {
            warn!(%error, "Failed to emit subtitle notice");
        }
    }

    pub(super) async fn display_loop(
        &self,
        mut stop: watch::Receiver<bool>,
        mut shutdown: watch::Receiver<bool>,
    ) {
        let mut tick = tokio::time::interval(Duration::from_millis(25));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut reported = Instant::now();
        let mut previous = QueueStats::default();
        loop {
            tokio::select! {
                biased;
                _ = stop.changed() => break,
                _ = shutdown.changed() => break,
                _ = tick.tick() => {},
            }
            if *stop.borrow()
                || *shutdown.borrow()
                || !self.clock.is_session_current(self.session_id)
            {
                break;
            }
            let now = Instant::now();
            {
                let mut queue = lock_or_recover(&self.queue);
                if !self.clock.is_session_current(self.session_id) {
                    break;
                }
                let action = queue.next_display(now);
                let stats = queue.stats(now);
                self.report_lines(&mut queue);
                if reported.elapsed() >= Duration::from_secs(5) {
                    let elapsed = reported.elapsed().as_secs_f64();
                    info!(
                        session_id = self.session_id,
                        depth = stats.depth,
                        oldest_ms = stats.oldest_ms,
                        enqueued = stats.enqueued,
                        completed = stats.completed,
                        displayed = stats.displayed,
                        skipped = stats.skipped,
                        input_per_second = (stats.enqueued - previous.enqueued) as f64 / elapsed,
                        output_per_second = (stats.displayed - previous.displayed) as f64 / elapsed,
                        "pipeline_queue"
                    );
                    if stats.depth > 3 || stats.oldest_ms > 3_000 {
                        warn!(
                            session_id = self.session_id,
                            depth = stats.depth,
                            oldest_ms = stats.oldest_ms,
                            "Subtitle throughput is falling behind"
                        );
                    }
                    previous = stats;
                    reported = now;
                }
                match action {
                    Some(Display::Show {
                        job,
                        mut result,
                        source_ms,
                    }) => {
                        if !self
                            .clock
                            .is_translation_current(job.frame.region_generation)
                        {
                            queue.reset();
                            self.generation.send_replace(queue.generation());
                            continue;
                        }
                        result.timestamp = timestamp();
                        result.total_ms =
                            now.saturating_duration_since(job.frame.started).as_millis() as u64;
                        result.cue_id = job.cue_id;
                        result.area_id = Some(self.area);
                        let translated =
                            result.display_state == TranslationDisplayState::Translated;
                        if translated {
                            self.shown.add(&result.translated);
                        }
                        result.slow =
                            translated && crate::pipeline_deadline::is_slow(result.model_ms);
                        info!(
                            session_id = self.session_id,
                            cue_id = job.cue_id,
                            capture_id = job.frame.token.capture_id,
                            capture_ms = job.frame.capture_ms,
                            sample_ms = job.frame.sample_ms,
                            ocr_ms = job.frame.ocr_ms,
                            model_ms = result.model_ms,
                            queue_ms = job.queue_ms,
                            source_ms,
                            total_ms = result.total_ms,
                            depth = stats.depth,
                            translated,
                            slow = result.slow,
                            "pipeline_frame_complete"
                        );
                        if result.slow {
                            // Counted for feedback records; usage statistics do not send it.
                            crate::runtime_diagnostics::failure(
                                self.session_id,
                                "TRANSLATION_SLOW",
                            );
                        }
                        if translated {
                            crate::runtime_diagnostics::cue_displayed(
                                self.session_id,
                                job.frame.ocr_ms,
                                result.model_ms,
                                result.total_ms,
                                result.acceleration.as_deref(),
                            );
                            crate::feedback::trace::observe(
                                job.frame.token,
                                "overlay",
                                "running",
                                None,
                                None,
                            );
                        }
                        let line = crate::llm::line_outcome(result.display_state, &result.warnings);
                        let outcome = self.clock.send_update(|update| {
                            result.update_id = update;
                            self.app.emit("translation-update", result)
                        });
                        queue.line_ended(
                            job.cue_id,
                            if outcome.is_ok() {
                                line
                            } else {
                                LineOutcome::Missed(Missed::Failed)
                            },
                        );
                        if translated {
                            let (status, code) = if outcome.is_ok() {
                                ("sent", None)
                            } else {
                                ("failed", Some("OVERLAY_SEND_FAILED"))
                            };
                            crate::feedback::trace::observe(
                                job.frame.token,
                                "overlay",
                                status,
                                None,
                                code,
                            );
                        }
                        if let Err(error) = outcome {
                            warn!(%error, "Failed to emit subtitle");
                        }
                    }
                    Some(Display::Clear) => {
                        let mut payload = TranslationPayload::no_subtitle_text(self.session_id, 0);
                        payload.area_id = Some(self.area);
                        self.clock.send_update(|update| {
                            payload.update_id = update;
                            let _ = self.app.emit("translation-update", payload);
                        });
                    }
                    None => {}
                }
            }
        }
    }
}
