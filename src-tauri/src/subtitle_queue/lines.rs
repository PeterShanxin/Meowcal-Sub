//! What became of each line that was to be translated. Counts only.
//!
//! A line counts once, by its last outcome, when it has left both the screen
//! and the queue. Until then a retry can still show it.

use super::{Entry, SubtitleQueue};
use std::collections::BTreeMap;

/// Why a line ended without a translation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Missed {
    Timeout,
    Failed,
    /// Translation fell so far behind that the queue skipped ahead.
    Behind,
    NotReady,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineOutcome {
    /// `retried` when an attempt failed before this answer.
    Shown {
        retried: bool,
    },
    Missed(Missed),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LineCounts {
    pub total: u32,
    pub recovered: u32,
    pub timeout: u32,
    pub failed: u32,
    pub behind: u32,
    pub not_ready: u32,
}

impl LineCounts {
    fn add(&mut self, outcome: LineOutcome) {
        self.total += 1;
        match outcome {
            LineOutcome::Shown { retried } => self.recovered += u32::from(retried),
            LineOutcome::Missed(Missed::Timeout) => self.timeout += 1,
            LineOutcome::Missed(Missed::Failed) => self.failed += 1,
            LineOutcome::Missed(Missed::Behind) => self.behind += 1,
            LineOutcome::Missed(Missed::NotReady) => self.not_ready += 1,
        }
    }
}

#[derive(Default)]
pub(super) struct Lines {
    /// Lines on screen or in the queue. None until an attempt has ended.
    open: BTreeMap<u64, Option<LineOutcome>>,
    counts: LineCounts,
}

impl Lines {
    pub(super) fn open(&mut self, id: u64) {
        self.open.entry(id).or_default();
    }

    /// A longer line replaced this partial one and counts in its place.
    pub(super) fn forget(&mut self, id: u64) {
        self.open.remove(&id);
    }

    pub(super) fn ended(&mut self, id: u64, outcome: LineOutcome) {
        let Some(last) = self.open.get_mut(&id) else {
            return;
        };
        let failed_before = matches!(last, Some(LineOutcome::Missed(_)));
        *last = Some(match outcome {
            LineOutcome::Shown { retried } => LineOutcome::Shown {
                retried: retried || failed_before,
            },
            missed => missed,
        });
    }
}

impl<R> SubtitleQueue<R> {
    /// How the attempt behind a displayed entry ended.
    pub fn line_ended(&mut self, id: u64, outcome: LineOutcome) {
        self.lines.ended(id, outcome);
        self.settle_lines();
    }

    /// The lines that settled since the last call.
    pub fn take_lines(&mut self) -> Option<LineCounts> {
        let counts = std::mem::take(&mut self.lines.counts);
        (counts.total > 0).then_some(counts)
    }

    /// Count the lines that nothing can change any more. One without an outcome
    /// was cancelled: the session stopped or its area moved.
    pub(super) fn settle_lines(&mut self) {
        let active = self.active.as_ref().map(|active| active.id);
        let queued = |entries: &std::collections::VecDeque<Entry<R>>, id| {
            entries.iter().any(|entry| entry.job.cue_id == id)
        };
        let Self { lines, entries, .. } = self;
        let Lines { open, counts } = lines;
        open.retain(|&id, outcome| {
            let waits = active == Some(id) || queued(entries, id);
            if let Some(outcome) = outcome.filter(|_| !waits) {
                counts.add(outcome);
            }
            waits
        });
    }
}
