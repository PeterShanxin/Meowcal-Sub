//! Windows writes into one of two buffers while the reader holds the other.
//! A static desktop may never produce a second frame. Keep the latest one
//! available for a new selection and release it as soon as it is superseded.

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

    /// Clone the frame handle, not its pixels. A reader can finish a copy
    /// even if a newer frame arrives or the display closes in the meantime.
    pub(super) fn current(&self, wait: Duration) -> Result<T, CaptureError>
    where
        T: Clone,
    {
        let slot = lock_or_recover(&self.slot);
        let (slot, _) = self
            .ready
            .wait_timeout_while(slot, wait, |state| !state.closed && state.pending.is_none())
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if slot.closed {
            return Err(CaptureError::DisplayChanged);
        }
        slot.pending.clone().ok_or_else(|| {
            CaptureError::GraphicsCaptureError("Timeout waiting for first frame".into())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Weak};

    struct Frame(usize, Weak<LatestFrame<Arc<Frame>>>);

    impl Drop for Frame {
        fn drop(&mut self) {
            if let Some(receiver) = self.1.upgrade() {
                assert!(receiver.slot.try_lock().is_ok(), "released under lock");
            }
        }
    }

    #[test]
    fn a_slow_consumer_can_resample_the_latest_frame_and_finish_an_older_copy() {
        let frames = Arc::new(LatestFrame::new());
        let weak = Arc::downgrade(&frames);
        let publish = |n| frames.publish(Arc::new(Frame(n, weak.clone())));
        for number in 1..=100 {
            publish(number);
            assert_eq!(weak.weak_count(), 2);
        }
        let current = || frames.current(Duration::ZERO);
        let latest = current().unwrap();
        assert_eq!(latest.0, 100);
        assert!(Arc::ptr_eq(&latest, &current().unwrap()));
        publish(101);
        assert_eq!(current().unwrap().0, 101);
        assert_eq!(latest.0, 100);
        frames.close();
        publish(102);
        assert_eq!(weak.weak_count(), 2);
        drop(latest);
        assert_eq!(weak.weak_count(), 1);
        assert!(matches!(current(), Err(CaptureError::DisplayChanged)));
        assert!(frames.check_open().is_err());
    }

    #[test]
    fn first_read_handles_timeout_arrival_and_display_loss() {
        let frames = LatestFrame::new();
        assert!(matches!(
            frames.current(Duration::from_millis(1)),
            Err(CaptureError::GraphicsCaptureError(_))
        ));
        let wait = Duration::from_secs(2);
        std::thread::scope(|scope| {
            scope.spawn(|| frames.publish(7));
            assert_eq!(frames.current(wait).unwrap(), 7);
        });
        let empty = LatestFrame::<u32>::new();
        std::thread::scope(|scope| {
            scope.spawn(|| empty.close());
            assert!(matches!(
                empty.current(wait),
                Err(CaptureError::DisplayChanged)
            ));
        });
    }
}
