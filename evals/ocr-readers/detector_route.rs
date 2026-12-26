//! Offline replay of the single-context ARM64 detector experiment.
//! Compile with rustc --test. No provider, files or processes are opened at run time.

use std::sync::mpsc::{Receiver, TryRecvError};
use std::time::Duration;

#[derive(Default)]
enum Cache<W> {
    #[default]
    Off,
    Cold,
    Pending {
        worker: W,
        ready: Receiver<()>,
        since: Duration,
    },
    Ready(W),
}

struct Frame {
    source: (u32, u32),
    tensor: (u32, u32),
    area_changed: bool,
    can_prepare: bool,
    elapsed: Duration,
}

impl<W> Cache<W> {
    // Only the owner of a verified, explicitly selected ARM64 context starts cold.
    // Each session owns its worker handle and its own completion channel.
    fn try_detect<T>(
        &mut self,
        frame: Frame,
        start: impl FnOnce() -> Option<(W, Receiver<()>)>,
        detect: impl FnOnce(&mut W) -> Option<T>,
    ) -> Option<T> {
        if frame.area_changed || frame.source != (1024, 150) || frame.tensor != (1024, 160) {
            return None;
        }

        // Taking the state leaves the session on CPU if the worker fails.
        let mut worker = match std::mem::take(self) {
            Self::Off => return None,
            Self::Cold => {
                *self = if frame.can_prepare {
                    let (worker, ready) = start()?;
                    Self::Pending {
                        worker,
                        ready,
                        since: frame.elapsed,
                    }
                } else {
                    Self::Cold
                };
                return None;
            }
            Self::Pending {
                worker,
                ready,
                since,
            } => match ready.try_recv() {
                Ok(()) => worker,
                Err(TryRecvError::Empty)
                    if frame.elapsed.saturating_sub(since) < Duration::from_secs(10) =>
                {
                    *self = Self::Pending {
                        worker,
                        ready,
                        since,
                    };
                    return None;
                }
                _ => return None,
            },
            Self::Ready(worker) => worker,
        };
        // The provider adapter must bound a ready read and reject invalid output.
        let result = detect(&mut worker)?;
        *self = Self::Ready(worker);
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::sync_channel;

    const PAIRS: &str = include_str!("../../docs/evidence/2026-12-23-arm64-detector.csv");

    fn frame() -> Frame {
        Frame {
            source: (1024, 150),
            tensor: (1024, 160),
            area_changed: false,
            can_prepare: true,
            elapsed: Duration::ZERO,
        }
    }

    #[test]
    fn replay_both_orders() {
        for (run, count, hits) in [("main", 120, 94), ("reverse", 20, 10)] {
            let mut cache = Cache::Cold;
            let (tx, rx) = sync_channel(1);
            let mut receiver = Some(rx);
            let mut last = None;
            let mut seen = 0;
            let mut accelerated = 0;
            for line in PAIRS.lines().skip(1) {
                let fields: Vec<_> = line.split(',').collect();
                if fields[0] != run {
                    continue;
                }
                let [_, tick, width, busy, slack, ready, observed, ..] = fields[..] else {
                    panic!("incomplete trace row");
                };
                assert_eq!(tick, seen.to_string());
                let w = width.parse().unwrap();
                let request = Frame {
                    source: (w, 150),
                    tensor: (w, 160),
                    area_changed: last.replace(w) != Some(w),
                    can_prepare: busy == "0" && slack.parse::<i64>().unwrap() > 160_000,
                    elapsed: Duration::from_millis(seen * 250),
                };
                // Replay the observed completion poll, without predicting device latency.
                if ready == "1" {
                    tx.try_send(()).unwrap();
                }
                let mut route = "rten";
                let hit = cache.try_detect(
                    request,
                    || {
                        route = "prepare";
                        Some(((), receiver.take().expect("only one worker per session")))
                    },
                    |_| Some(()),
                );
                if hit.is_some() {
                    accelerated += 1;
                    route = "qnn";
                }
                assert_eq!(route, observed, "{run} frame {tick}");
                seen += 1;
            }
            assert_eq!((seen, accelerated), (count, hits));
        }
    }

    fn assert_cpu(cache: &mut Cache<()>, request: Frame) {
        assert_eq!(
            cache.try_detect::<()>(
                request,
                || panic!("unexpected preparation"),
                |_| panic!("unexpected inference")
            ),
            None
        );
    }

    #[test]
    fn no_worker_by_default_or_for_an_unverified_shape() {
        assert_cpu(&mut Cache::default(), frame());
        let mut cold = Cache::Cold;
        for invalid in [
            Frame {
                area_changed: true,
                ..frame()
            },
            Frame {
                source: (1024, 149),
                ..frame()
            },
            Frame {
                tensor: (1024, 128),
                ..frame()
            },
            Frame {
                can_prepare: false,
                ..frame()
            },
        ] {
            assert_cpu(&mut cold, invalid);
        }
        assert!(matches!(cold, Cache::Cold));
    }

    #[test]
    fn a_late_reply_cannot_warm_another_session() {
        let (old_tx, old_rx) = sync_channel(1);
        let (new_tx, new_rx) = sync_channel(1);
        let mut first = Cache::Cold;
        let mut second = Cache::Cold;
        assert_eq!(
            first.try_detect(frame(), || Some(((), old_rx)), |_| Some(())),
            None
        );
        assert_eq!(
            second.try_detect(frame(), || Some(((), new_rx)), |_| Some(())),
            None
        );
        old_tx.try_send(()).unwrap();
        assert_cpu(&mut second, frame());
        drop(first);
        assert!(matches!(
            old_tx.try_send(()),
            Err(std::sync::mpsc::TrySendError::Disconnected(()))
        ));
        new_tx.try_send(()).unwrap();
        assert_cpu(
            &mut second,
            Frame {
                area_changed: true,
                ..frame()
            },
        );
        assert_eq!(
            second.try_detect(frame(), || unreachable!(), |_| Some(7)),
            Some(7)
        );
    }

    #[test]
    fn failure_latches_cpu_for_this_session() {
        let mut failed = Cache::Cold;
        assert_eq!(failed.try_detect(frame(), || None, |_| Some(())), None);
        assert_cpu(&mut failed, frame());
        let mut active = Cache::Ready(());
        assert_eq!(
            active.try_detect::<()>(frame(), || unreachable!(), |_| None),
            None
        );
        assert_cpu(&mut active, frame());
    }

    #[test]
    fn pending_worker_is_released_on_timeout_disconnect_or_stop() {
        for reason in ["timeout", "disconnect", "stop"] {
            let (tx, rx) = sync_channel(1);
            let (owner, watch) = sync_channel::<()>(1);
            let mut cache = Cache::Cold;
            assert_eq!(
                cache.try_detect(frame(), || Some((owner, rx)), |_| Some(())),
                None
            );
            if reason == "stop" {
                drop(cache);
                assert!(tx.try_send(()).is_err());
            } else {
                let mut request = frame();
                if reason == "disconnect" {
                    drop(tx);
                } else {
                    request.elapsed = Duration::from_secs(10);
                }
                assert_eq!(
                    cache.try_detect(request, || unreachable!(), |_| Some(())),
                    None
                );
                assert!(matches!(cache, Cache::Off));
            }
            assert_eq!(watch.try_recv(), Err(TryRecvError::Disconnected));
        }
    }
}
