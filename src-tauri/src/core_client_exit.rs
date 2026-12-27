use super::{Failure, Transport};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub(super) fn terminate_child(child: &mut std::process::Child) {
    let _ = child.kill();
    let _ = child.wait();
}

impl Transport {
    /// Stopping Core closes its stdout too, and the reader can report that
    /// before the request loop sees the deadline or cancellation. Name the
    /// cause instead of reporting every close as Core's own exit.
    pub(super) fn closed(
        &mut self,
        method: &str,
        deadline: &Mutex<Instant>,
        cancelled: Option<&Arc<AtomicBool>>,
    ) -> Failure {
        Failure::Fatal(if self.kill_switch.killed.load(Ordering::SeqCst) {
            if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                "CORE_REQUEST_CANCELLED".to_string()
            } else if Instant::now() >= *crate::sync_utils::lock_or_recover(deadline) {
                format!("CORE_REQUEST_TIMEOUT: {method}")
            } else {
                "CORE_STDOUT_EOF: stopped by the app".to_string()
            }
        } else {
            self.exit_status().map_or_else(
                || "CORE_STDOUT_EOF: Core closed its output".to_string(),
                |status| format!("CORE_STDOUT_EOF: Core exited ({status})"),
            )
        })
    }

    /// Core's exit status, allowing a moment for the process to finish
    /// exiting after it closed its output.
    fn exit_status(&mut self) -> Option<std::process::ExitStatus> {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(2) {
            match self.child.try_wait() {
                Ok(Some(status)) => return Some(status),
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => return None,
            }
        }
        None
    }
}
