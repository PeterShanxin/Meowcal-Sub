//! What Meowcal itself put on the screen a moment ago.

use crate::ocr::scout::identity;
use crate::sync_utils::lock_or_recover;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// The translations on screen a moment ago. When the overlay is visible to
/// screen capture, a scan reads Meowcal's own plates; they must not be found
/// as subtitles.
#[derive(Clone, Default)]
pub struct Shown(Arc<Mutex<VecDeque<String>>>);

impl Shown {
    const KEPT: usize = 24;

    pub fn add(&self, text: &str) {
        let text = identity(text);
        if text.is_empty() {
            return;
        }
        let mut shown = lock_or_recover(&self.0);
        if shown.len() == Self::KEPT {
            shown.pop_front();
        }
        shown.push_back(text);
    }

    pub fn holds(&self, text: &str) -> bool {
        let text = identity(text);
        text.chars().count() >= 2
            && lock_or_recover(&self.0)
                .iter()
                .any(|shown| shown.contains(&text) || text.contains(shown.as_str()))
    }
}
