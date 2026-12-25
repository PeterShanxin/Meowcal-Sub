//! Whether the film is playing, told from the picture alone.
//!
//! A frame of the whole monitor is averaged over a small grid now and then. A
//! film changes many squares from one look to the next; a pointer, a player's
//! controls or a clock changes a few, or changes many only once. No picture is
//! kept: the grid of the last look is all there is.
//!
//! "Paused" needs a film that was seen moving first. A still page looks the
//! same as a paused film, and nothing may be concluded from it.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

const COLUMNS: usize = 64;
const ROWS: usize = 36;
/// How far a square's brightness moves before it counts as changed. The noise
/// of a compressed film that stands still stays under it.
const DRIFT: u8 = 3;
/// Share of the squares that change in a film, even a small one with one
/// person talking. A pointer changes a few squares at most.
const MOVED: f32 = 0.008;
/// When more than this share changes in one look and nothing moves after it,
/// another window came to the front. A film that fills the screen changes as
/// much time and again; there the last change is only its last frame.
const REPLACED: f32 = 0.6;
/// The looks a verdict rests on, and how many of them have to have moved. The
/// controls of a player come and go in two.
const LOOKS: usize = 6;
const MOVING_LOOKS: usize = 4;
/// This many looks in a row without a change end the playing.
const STILL_LOOKS: usize = 3;
/// Looks closer together than this say little; further apart than that they
/// no longer belong together.
const EVERY: Duration = Duration::from_millis(1_000);
const AT_LEAST_EVERY: Duration = Duration::from_secs(2);
const BROKEN_AFTER: Duration = Duration::from_secs(10);
/// With less than this share of the screen to look at there is no verdict.
const ENOUGH: f32 = 0.1;
/// Pauses are remembered this long.
const REMEMBERED: Duration = Duration::from_secs(20 * 60);
/// A line read this long after the picture stopped still belongs to the film:
/// reading it took a moment.
const LATE_READ: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    /// Nothing is known: a still page, too few looks, or no film.
    Unknown,
    Playing {
        since: Instant,
    },
    Paused,
}

struct Pause {
    from: Instant,
    /// `None` while it lasts.
    until: Option<Instant>,
}

pub(crate) struct Motion {
    grid: Vec<Option<u8>>,
    /// When each recent look was taken, and the share of squares it changed.
    looks: VecDeque<(Instant, f32)>,
    state: State,
    pauses: VecDeque<Pause>,
}

impl Default for Motion {
    fn default() -> Self {
        Self {
            grid: Vec::new(),
            looks: VecDeque::with_capacity(LOOKS),
            state: State::Unknown,
            pauses: VecDeque::new(),
        }
    }
}

impl Motion {
    /// Whether it is time for another look.
    pub(crate) fn due(&self, now: Instant) -> bool {
        self.looks
            .back()
            .is_none_or(|(last, _)| now.saturating_duration_since(*last) >= EVERY)
    }

    /// Whether a frame should be taken for a look alone, when nothing else
    /// has needed one for a while.
    pub(crate) fn overdue(&self, now: Instant) -> bool {
        self.looks
            .back()
            .is_none_or(|(last, _)| now.saturating_duration_since(*last) >= AT_LEAST_EVERY)
    }

    /// Look at a BGRA frame of the whole monitor. `ignored` tells which places,
    /// as shares of the width and height, are not the film's: subtitles change
    /// while a film stands still, and Meowcal draws over it.
    pub(crate) fn look(
        &mut self,
        pixels: &[u8],
        size: (u32, u32),
        ignored: impl Fn(f32, f32) -> bool,
        now: Instant,
    ) {
        if !self.due(now) {
            return;
        }
        let Some(grid) = grid(pixels, size, ignored) else {
            return;
        };
        let broken = self
            .looks
            .back()
            .is_none_or(|(last, _)| now.saturating_duration_since(*last) > BROKEN_AFTER);
        let before = std::mem::replace(&mut self.grid, grid);
        if broken {
            self.forget(now);
            self.looks.push_back((now, 0.0));
            return;
        }
        let Some(changed) = changed(&before, &self.grid) else {
            self.forget(now);
            return;
        };
        if self.looks.len() == LOOKS {
            self.looks.pop_front();
        }
        self.looks.push_back((now, changed));
        self.judge(now);
    }

    fn judge(&mut self, now: Instant) {
        let moved = |look: &&(Instant, f32)| look.1 >= MOVED;
        let still = self
            .looks
            .iter()
            .rev()
            .take_while(|look| !moved(look))
            .count();
        if self.looks.iter().filter(moved).count() >= MOVING_LOOKS && still < STILL_LOOKS {
            if !matches!(self.state, State::Playing { .. }) {
                self.resume(now);
                self.state = State::Playing { since: now };
            }
        } else if still == STILL_LOOKS {
            // Judged once, while the looks before the last change are at hand.
            let mut moving = self.looks.iter().rev().skip(still).copied();
            let last_moved = moving.next();
            let much_before = moving.any(|(_, share)| share >= REPLACED / 2.0);
            // Something else came to the front, or the film left the screen.
            if !much_before && last_moved.is_some_and(|(_, share)| share >= REPLACED) {
                self.resume(now);
                self.state = State::Unknown;
            } else if matches!(self.state, State::Playing { .. }) {
                let from = last_moved.map_or(now, |(at, _)| at);
                self.pauses.push_back(Pause { from, until: None });
                self.state = State::Paused;
            }
        }
        while self
            .pauses
            .front()
            .and_then(|pause| pause.until)
            .is_some_and(|until| now.saturating_duration_since(until) > REMEMBERED)
        {
            self.pauses.pop_front();
        }
    }

    fn resume(&mut self, now: Instant) {
        if let Some(pause) = self.pauses.back_mut() {
            pause.until.get_or_insert(now);
        }
    }

    fn forget(&mut self, now: Instant) {
        self.resume(now);
        self.looks.clear();
        self.state = State::Unknown;
    }

    /// How long the film has been playing without a pause, if it is.
    pub(crate) fn playing(&self, now: Instant) -> Option<Duration> {
        match self.state {
            State::Playing { since } => Some(now.saturating_duration_since(since)),
            _ => None,
        }
    }

    /// How much of the time since `since` the film stood still. Only a pause
    /// that began after it counts: what came up while the film was already
    /// paused is not part of the film.
    pub(crate) fn paused_since(&self, since: Instant, now: Instant) -> Duration {
        self.pauses
            .iter()
            .filter(|pause| pause.from + LATE_READ >= since)
            .map(|pause| {
                pause
                    .until
                    .unwrap_or(now)
                    .saturating_duration_since(pause.from.max(since))
            })
            .sum()
    }
}

/// The brightness of each square, or `None` for one that is not the film's.
fn grid(
    pixels: &[u8],
    (width, height): (u32, u32),
    ignored: impl Fn(f32, f32) -> bool,
) -> Option<Vec<Option<u8>>> {
    let (width, height) = (width as usize, height as usize);
    if width < COLUMNS || height < ROWS || pixels.len() < width * height * 4 {
        return None;
    }
    // Six by six samples in each square say enough.
    let step = (width / COLUMNS / 6).max(1);
    let mut grid = Vec::with_capacity(COLUMNS * ROWS);
    for row in 0..ROWS {
        for column in 0..COLUMNS {
            let middle = |index: usize, of: usize| (index as f32 + 0.5) / of as f32;
            if ignored(middle(column, COLUMNS), middle(row, ROWS)) {
                grid.push(None);
                continue;
            }
            let (left, right) = (column * width / COLUMNS, (column + 1) * width / COLUMNS);
            let (top, bottom) = (row * height / ROWS, (row + 1) * height / ROWS);
            let (mut sum, mut count) = (0u32, 0u32);
            for y in (top..bottom).step_by(step) {
                for x in (left..right).step_by(step) {
                    // Green carries most of what the eye calls brightness.
                    sum += u32::from(pixels[(y * width + x) * 4 + 1]);
                    count += 1;
                }
            }
            grid.push(Some((sum / count.max(1)) as u8));
        }
    }
    Some(grid)
}

/// The share of the squares seen both times that changed.
fn changed(before: &[Option<u8>], now: &[Option<u8>]) -> Option<f32> {
    let (mut seen, mut changed) = (0u32, 0u32);
    for (before, now) in before.iter().zip(now) {
        if let (Some(before), Some(now)) = (before, now) {
            seen += 1;
            changed += u32::from(before.abs_diff(*now) > DRIFT);
        }
    }
    (seen as f32 >= ENOUGH * (COLUMNS * ROWS) as f32).then_some(changed as f32 / seen as f32)
}

#[cfg(test)]
#[path = "capture_motion_tests.rs"]
mod tests;
