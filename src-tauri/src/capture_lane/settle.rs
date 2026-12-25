//! When an area goes.
//!
//! An area Meowcal found is shown and translated from its first line. What
//! tells a subtitle from a title, a menu or a watermark is that the next line
//! replaces it or it goes: a found area whose first line is still standing a
//! while later is taken away without a word, and so is one whose subtitles
//! stopped. Only an area the user drew is asked about.
//!
//! While the film is paused no time passes for an area: a subtitle the user
//! paused on stands as still as a title does.

use super::Lane;
use crate::app_state::AppState;
use crate::capture_area_commands::{suggest, AreaSuggestion};
use crate::capture_areas::{AreaId, AreaOrigin, AreaSet};
use crate::capture_motion::Motion;
use crate::capture_scan::Watch;
use crate::capture_seek::Lost;
use crate::sync_utils::lock_or_recover;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tracing::info;

/// A found area that never read a line was a wrong guess.
const WRONG_GUESS_AFTER: Duration = Duration::from_secs(20);
/// A found area whose first line has stood this long without a blank moment
/// is not a subtitle.
const UNCHANGED_AFTER: Duration = Duration::from_secs(15);
/// Allow a minute without readable text after the last subtitle disappears.
const FOUND_QUIET_AFTER: Duration = Duration::from_secs(60);
/// A final credits card looks like a paused subtitle. Limit how long it can
/// keep a found area without another new line.
const STATIC_TEXT_AFTER: Duration = Duration::from_secs(10 * 60);
/// When a new subtitle has no place, a found area gives up its own after this
/// long without a new line: sooner while it has yet to show a second one.
const UNPROVEN_GIVES_WAY_AFTER: Duration = Duration::from_secs(6);
const GIVES_WAY_AFTER: Duration = Duration::from_secs(15);
/// A drawn area this long without any text is worth asking the user about.
const DRAWN_QUIET_AFTER: Duration = Duration::from_secs(90);
/// The user's only area without a new line for this long may have lost its
/// subtitles; see `capture_seek`.
const LOST_AFTER: Duration = Duration::from_secs(60);

/// What to do about an area now.
#[derive(Debug, PartialEq, Eq)]
enum Verdict {
    Stay,
    /// Remove a found area. `read` is false for one that never read a line;
    /// its spot is found again only once its text changes.
    Retire {
        read: bool,
    },
    /// Ask the user whether a drawn area is still needed.
    Ask,
}

impl Lane {
    /// A line was read here. Only one that is new to this place counts: a
    /// label that flickers between two readings is not a subtitle.
    pub(super) fn heard(&mut self, text: &str, at: Instant) {
        if self.recent.take(text) {
            self.lines += 1;
            self.spoke_at = Some(at);
            self.cleared = false;
        }
    }

    /// What this area has shown: how many new lines, how long since the last
    /// one, and whether that line is still standing.
    fn told(&self, motion: &Motion, now: Instant) -> Told {
        let played = |since: Instant| {
            now.saturating_duration_since(since)
                .saturating_sub(motion.paused_since(since, now))
        };
        Told {
            lines: self.lines,
            silent: played(self.spoke_at.unwrap_or(self.since)),
            waited: self.silent(now),
            standing: !self.cleared,
            blank: played(self.seen_at.unwrap_or(self.since)),
            playing: motion.playing(now).unwrap_or_default(),
        }
    }

    fn silent(&self, now: Instant) -> Duration {
        now.saturating_duration_since(self.spoke_at.unwrap_or(self.since))
    }

    /// What this area read, to remember with its spot.
    fn read(&self) -> Option<String> {
        (!self.recent.is_empty()).then(|| self.recent.text())
    }
}

#[derive(Clone, Copy)]
struct Told {
    lines: u32,
    /// How long since the last new line, pauses of the film left out.
    silent: Duration,
    /// The same with pauses counted.
    waited: Duration,
    /// The last new line has been on screen ever since. A subtitle is gone
    /// before long; a title, a menu or a watermark stays.
    standing: bool,
    /// How long since the area read any text, pauses left out. A line that
    /// repeats an earlier one is not new, yet it shows the user's area is
    /// still in use.
    blank: Duration,
    /// How long the film has been seen playing without a pause.
    playing: Duration,
}

pub(crate) fn found_any(lanes: &[Lane]) -> bool {
    lanes.iter().any(|lane| lane.origin == AreaOrigin::Found)
}

/// The user's only area, once it has read nothing new for a while. With
/// automatic finding on, the scan finds the new place by itself.
pub(crate) fn lost(lanes: &[Lane], auto_find: bool, now: Instant) -> Option<Lost> {
    let [lane] = lanes else { return None };
    (!auto_find && lane.origin == AreaOrigin::Drawn && lane.silent(now) >= LOST_AFTER).then(|| {
        Lost {
            id: lane.id,
            region: lane.region,
            read: lane.spoke_at.is_some(),
        }
    })
}

/// A found area that showed a new line this recently is busy.
const BUSY_WITHIN: Duration = Duration::from_secs(20);
/// A found area this young may still be resized to its lines.
const FITTED_AFTER: Duration = Duration::from_secs(60);

/// What a scan of the whole screen could still do, which sets its pace.
pub(crate) fn watch(lanes: &[Lane], full: bool, now: Instant) -> Watch {
    let found = lanes
        .iter()
        .filter(|lane| lane.origin == AreaOrigin::Found)
        .map(|lane| (lane.silent(now), now.saturating_duration_since(lane.since)));
    watch_for(lanes.len(), full, found)
}

/// `found` is how long each found area has been silent, and how old it is.
fn watch_for(areas: usize, full: bool, found: impl Iterator<Item = (Duration, Duration)>) -> Watch {
    let mut found = found.peekable();
    if areas == 0 {
        Watch::Searching
    } else if !full {
        Watch::Looking
    } else if found.peek().is_none() {
        Watch::Closed
    } else if found.all(|(silent, age)| silent < BUSY_WITHIN && age >= FITTED_AFTER) {
        Watch::Following
    } else {
        Watch::Looking
    }
}

/// What an area has `told` means. `kept` is true when the user gave the
/// area's plate a place or merged it; such an area is not removed behind
/// their back.
fn verdict(origin: AreaOrigin, told: Told, kept: bool) -> Verdict {
    let Told {
        lines,
        silent,
        waited,
        standing,
        blank,
        playing,
    } = told;
    // The picture moved all along and this text did not: it is part of the
    // picture, whatever was read here before.
    let furniture = standing && silent.min(playing) >= FOUND_QUIET_AFTER;
    match (origin, lines) {
        (AreaOrigin::Found, _) if kept => Verdict::Stay,
        (AreaOrigin::Found, 0) if silent >= WRONG_GUESS_AFTER => Verdict::Retire { read: false },
        (AreaOrigin::Found, 1)
            if (standing && silent >= UNCHANGED_AFTER) || silent >= FOUND_QUIET_AFTER =>
        {
            Verdict::Retire { read: true }
        }
        (AreaOrigin::Found, 2..) if blank >= FOUND_QUIET_AFTER || furniture => {
            Verdict::Retire { read: true }
        }
        (AreaOrigin::Found, 1..) if waited >= STATIC_TEXT_AFTER => Verdict::Retire { read: true },
        (AreaOrigin::Drawn, _) if blank >= DRAWN_QUIET_AFTER => Verdict::Ask,
        _ => Verdict::Stay,
    }
}

/// Whether a found area with `lines` new lines, silent for `silent`, may give
/// its place to a new subtitle.
fn may_give_way(lines: u32, silent: Duration) -> bool {
    silent
        >= if lines <= 1 {
            UNPROVEN_GIVES_WAY_AFTER
        } else {
            GIVES_WAY_AFTER
        }
}

/// The found area to give its place away: one whose single line stood still
/// first, then one that read nothing, then the longest silent of the rest.
fn gives_way(lanes: &[Lane], areas: &AreaSet, now: Instant) -> Option<(AreaId, Option<String>)> {
    lanes
        .iter()
        .filter(|lane| {
            lane.origin == AreaOrigin::Found
                && !areas.is_kept(lane.id)
                && may_give_way(lane.lines, lane.silent(now))
        })
        .max_by_key(|lane| (lane.lines == 1, lane.lines == 0, lane.silent(now)))
        .map(|lane| (lane.id, lane.read()))
}

/// Remove the found areas that are not subtitles or whose subtitles are gone,
/// make room for a subtitle that had none, and ask about a drawn area that
/// has shown nothing for a long time.
pub(crate) fn settle(app: &AppHandle, lanes: &mut [Lane], motion: &Motion, now: Instant) {
    let state = app.state::<AppState>();
    let mut areas = lock_or_recover(&state.areas);
    // Nobody wants their only area removed. When its subtitles are elsewhere,
    // `capture_seek` finds them.
    let alone = lanes.len() == 1 && !areas.auto_find();
    for lane in lanes.iter_mut() {
        let kept = areas.is_kept(lane.id);
        match verdict(lane.origin, lane.told(motion, now), kept) {
            Verdict::Stay => {}
            Verdict::Ask if alone => {}
            Verdict::Retire { read } => {
                info!(area = lane.id, read, "Found subtitle area retired");
                areas.retire_found(lane.id, lane.read().filter(|_| read));
            }
            Verdict::Ask if !std::mem::replace(&mut lane.asked, true) => {
                suggest(app, AreaSuggestion::QuietArea { id: lane.id });
            }
            Verdict::Ask => {}
        }
    }
    if areas.take_crowded() {
        if let Some((stale, read)) = gives_way(lanes, &areas, now) {
            info!(area = stale, "Found subtitle area made room");
            areas.retire_found(stale, read);
        }
    }
}

#[cfg(test)]
#[path = "settle_tests.rs"]
mod tests;
