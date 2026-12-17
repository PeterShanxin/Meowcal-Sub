//! The screen can refresh much faster than a subtitle reader. Keeping both
//! Windows buffers checked out stalls the producer until the next OCR tick.
//! Keep one pending frame and return its predecessor to the pool immediately.

use super::CaptureError;
use crate::sync_utils::lock_or_recover;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

struct Slot<T> {
    pending: Option<T>,
    closed: bool,
}

pub(super) struct LatestFrame<T> {
    slot: Mutex<Slot<T>>,
    ready: Condvar,
}

impl<T> LatestFrame<T> {
    pub(super) fn new() -> Self {
        Self {
            slot: Mutex::new(Slot {
                pending: None,
                closed: false,
            }),
            ready: Condvar::new(),
        }
    }

    pub(super) fn publish(&self, frame: T) {
        let old = {
            let mut slot = lock_or_recover(&self.slot);
            if slot.closed {
                return;
            }
            slot.pending.replace(frame)
        };
        self.ready.notify_one();
        // Returning a frame to Windows can call back into the driver.
        drop(old);
    }

    pub(super) fn close(&self) {
        let pending = {
            let mut slot = lock_or_recover(&self.slot);
            slot.closed = true;
            slot.pending.take()
        };
        self.ready.notify_one();
        drop(pending);
    }

    pub(super) fn check_open(&self) -> Result<(), CaptureError> {
        if lock_or_recover(&self.slot).closed {
            return Err(CaptureError::DisplayChanged);
        }
        Ok(())
    }

    /// Only the first frame needs to wait. Subsequent reads can use the
    /// staging texture when the desktop has not changed.
    pub(super) fn take(&self, wait: Duration) -> Result<Option<T>, CaptureError> {
        let mut slot = lock_or_recover(&self.slot);
        if !wait.is_zero() {
            (slot, _) = self
                .ready
                .wait_timeout_while(slot, wait, |state| !state.closed && state.pending.is_none())
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        if slot.closed {
            return Err(CaptureError::DisplayChanged);
        }
        Ok(slot.pending.take())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Weak};

    struct Frame(usize, Weak<LatestFrame<Frame>>);

    impl Drop for Frame {
        fn drop(&mut self) {
            if let Some(receiver) = self.1.upgrade() {
                assert!(receiver.slot.try_lock().is_ok(), "released under lock");
            }
        }
    }

    #[test]
    fn a_slow_consumer_gets_the_newest_frame_once() {
        let frames = Arc::new(LatestFrame::new());
        let weak = Arc::downgrade(&frames);
        for number in 1..=100 {
            frames.publish(Frame(number, weak.clone()));
            assert_eq!(weak.weak_count(), 2);
        }
        let latest = frames.take(Duration::ZERO).unwrap().unwrap();
        assert_eq!(latest.0, 100);
        assert!(frames.take(Duration::ZERO).unwrap().is_none());
        frames.publish(Frame(101, weak.clone()));
        frames.close();
        frames.publish(Frame(102, weak.clone()));
        drop(latest);
        assert_eq!(weak.weak_count(), 1);
        assert!(matches!(
            frames.take(Duration::ZERO),
            Err(CaptureError::DisplayChanged)
        ));
        assert!(frames.check_open().is_err());
    }

    #[test]
    fn first_read_handles_timeout_arrival_and_display_loss() {
        let frames = LatestFrame::new();
        assert!(frames.take(Duration::from_millis(1)).unwrap().is_none());
        let wait = Duration::from_secs(2);
        std::thread::scope(|scope| {
            scope.spawn(|| frames.publish(7));
            assert_eq!(frames.take(wait).unwrap(), Some(7));
            scope.spawn(|| frames.close());
            assert!(matches!(
                frames.take(wait),
                Err(CaptureError::DisplayChanged)
            ));
        });
    }
}
