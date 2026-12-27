//! Previews that a report can still send. They exist only in memory.
use super::Preview;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, LazyLock, Mutex};
use uuid::Uuid;

#[derive(Default)]
pub(super) struct Snapshots {
    fault: VecDeque<Arc<Preview>>,
    general: VecDeque<Arc<Preview>>,
    /// By request ID. A report can be tried again long after its form closed.
    held: HashMap<Uuid, Arc<Preview>>,
}

impl Snapshots {
    pub(super) fn save(&mut self, preview: Arc<Preview>, fault: bool) {
        // A fault stays actionable while the user opens unrelated general reports.
        let lane = if fault {
            &mut self.fault
        } else {
            &mut self.general
        };
        if lane.len() == 4 {
            lane.pop_front();
        }
        lane.push_back(preview);
    }
    /// The snapshot for a report that is being sent. It stays until the report is released.
    pub(super) fn hold(&mut self, request: Uuid, id: &str) -> Option<Arc<Preview>> {
        let mut known = self.held.values().chain(&self.general).chain(&self.fault);
        let preview = Arc::clone(known.find(|p| p.snapshot_id == id)?);
        self.held.insert(request, Arc::clone(&preview));
        Some(preview)
    }
    fn release(&mut self, requests: &[Uuid]) {
        for request in requests {
            self.held.remove(request);
        }
    }
}

pub(super) static PREVIEWS: LazyLock<Mutex<Snapshots>> = LazyLock::new(Mutex::default);

/// The main webview has dropped these reports and cannot send them again.
#[tauri::command]
pub fn feedback_release(
    window: tauri::WebviewWindow,
    request_ids: Vec<Uuid>,
) -> Result<(), String> {
    super::require_main(&window)?;
    crate::sync_utils::lock_or_recover(&PREVIEWS).release(&request_ids);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(cache: &mut Snapshots, fault: bool) -> Arc<Preview> {
        let preview = Arc::new(Preview::from_frame(None));
        cache.save(Arc::clone(&preview), fault);
        preview
    }

    #[test]
    fn unrelated_reports_cannot_evict_the_current_fault() {
        let mut cache = Snapshots::default();
        let fault = saved(&mut cache, true);
        for _ in 0..9 {
            saved(&mut cache, false);
        }
        let held = cache.hold(Uuid::new_v4(), &fault.snapshot_id).unwrap();
        assert!(Arc::ptr_eq(&fault, &held));
        assert_eq!(cache.general.len(), 4);
    }

    #[test]
    fn newer_reports_cannot_evict_a_report_that_can_still_be_sent() {
        let mut cache = Snapshots::default();
        let (first, request) = (saved(&mut cache, false), Uuid::new_v4());
        cache.hold(request, &first.snapshot_id).unwrap();
        for _ in 0..9 {
            let newer = saved(&mut cache, false);
            cache.hold(Uuid::new_v4(), &newer.snapshot_id).unwrap();
        }
        let held = cache.hold(request, &first.snapshot_id).unwrap();
        assert!(Arc::ptr_eq(&first, &held));
        cache.release(&[request]);
        assert!(cache.hold(request, &first.snapshot_id).is_none());
    }

    #[test]
    fn two_reports_of_one_fault_are_released_separately() {
        let mut cache = Snapshots::default();
        let fault = saved(&mut cache, true);
        let (first, second) = (Uuid::new_v4(), Uuid::new_v4());
        cache.hold(first, &fault.snapshot_id).unwrap();
        cache.hold(second, &fault.snapshot_id).unwrap();
        for _ in 0..4 {
            saved(&mut cache, true);
        }
        cache.release(&[second]);
        assert!(cache.hold(first, &fault.snapshot_id).is_some());
    }
}
