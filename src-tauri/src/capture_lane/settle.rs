//! When an area goes.
//!
//! An area Meowcal found is shown and translated from its first line. What
//! tells a subtitle from a title, a menu or a watermark is that the next line
//! replaces it or it goes: a found area whose first line is still standing a
//! while later is taken away without a word, and so is one whose subtitles
//! stopped. Only an area the user drew is asked about.

use super::Lane;
use crate::app_state::AppState;
use crate::capture_area_commands::{suggest, AreaSuggestion};
use crate::capture_areas::{AreaId, AreaOrigin, AreaSet};
use crate::capture_scan::Watch;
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
    fn told(&self, now: Instant) -> Told {
        Told {
            lines: self.lines,
            silent: self.silent(now),
            standing: !self.cleared,
            blank: now.saturating_duration_since(self.seen_at.unwrap_or(self.since)),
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
    silent: Duration,
    /// The last new line has been on screen ever since. A subtitle is gone
    /// before long; a title, a menu or a watermark stays.
    standing: bool,
    /// How long since the area read any text. A line that repeats an earlier
    /// one is not new, yet it shows the user's area is still in use.
    blank: Duration,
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
        standing,
        blank,
    } = told;
    match (origin, lines) {
        (AreaOrigin::Found, _) if kept => Verdict::Stay,
        (AreaOrigin::Found, 0) if silent >= WRONG_GUESS_AFTER => Verdict::Retire { read: false },
        (AreaOrigin::Found, 1)
            if (standing && silent >= UNCHANGED_AFTER) || silent >= FOUND_QUIET_AFTER =>
        {
            Verdict::Retire { read: true }
        }
        (AreaOrigin::Found, 2..) if blank >= FOUND_QUIET_AFTER || silent >= STATIC_TEXT_AFTER => {
            Verdict::Retire { read: true }
        }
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
pub(crate) fn settle(app: &AppHandle, lanes: &mut [Lane], now: Instant) {
    let state = app.state::<AppState>();
    let mut areas = lock_or_recover(&state.areas);
    for lane in lanes.iter_mut() {
        let kept = areas.is_kept(lane.id);
        match verdict(lane.origin, lane.told(now), kept) {
            Verdict::Stay => {}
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
mod tests {
    use super::*;

    /// No further readings since the last new line.
    fn told(lines: u32, silent: Duration) -> Told {
        Told {
            lines,
            silent,
            standing: true,
            blank: silent,
        }
    }

    #[test]
    fn a_paused_second_line_keeps_its_found_area_until_a_minute_without_text() {
        let paused = Told {
            lines: 2,
            silent: Duration::from_secs(120),
            standing: true,
            blank: Duration::ZERO,
        };
        let found = |told| verdict(AreaOrigin::Found, told, false);
        assert_eq!(found(paused), Verdict::Stay);
        let gone = |seconds| Told {
            silent: paused.silent + Duration::from_secs(seconds),
            standing: false,
            blank: Duration::from_secs(seconds),
            ..paused
        };
        assert_eq!(found(gone(59)), Verdict::Stay);
        assert_eq!(found(gone(60)), Verdict::Retire { read: true });
    }

    #[test]
    fn static_text_after_dialogue_cannot_keep_a_found_area_forever() {
        let found = |seconds| {
            let reading = Told {
                blank: Duration::ZERO,
                ..told(2, Duration::from_secs(seconds))
            };
            verdict(AreaOrigin::Found, reading, false)
        };
        assert_eq!(found(599), Verdict::Stay);
        assert_eq!(found(600), Verdict::Retire { read: true });
    }

    #[test]
    fn a_found_area_the_user_placed_or_merged_is_never_removed() {
        let long = STATIC_TEXT_AFTER * 2;
        for lines in [0, 1, 5] {
            assert_eq!(
                verdict(AreaOrigin::Found, told(lines, long), true),
                Verdict::Stay
            );
        }
    }

    #[test]
    fn a_found_area_goes_when_it_reads_nothing_one_line_only_or_goes_blank() {
        let found = |lines, silent| verdict(AreaOrigin::Found, told(lines, silent), false);
        let soon = Duration::from_secs(3);
        // It is shown from the start, whatever it turns out to be.
        for lines in [0, 1, 5] {
            assert_eq!(found(lines, soon), Verdict::Stay);
        }
        assert_eq!(found(0, WRONG_GUESS_AFTER), Verdict::Retire { read: false });
        // A title, a menu or a watermark is still readable.
        let title = Told {
            blank: Duration::ZERO,
            ..told(1, UNCHANGED_AFTER)
        };
        assert_eq!(
            verdict(AreaOrigin::Found, title, false),
            Verdict::Retire { read: true }
        );
        // A subtitle outlasts a pause in the dialogue, and not the end of it.
        assert_eq!(found(2, UNCHANGED_AFTER), Verdict::Stay);
        assert_eq!(found(2, FOUND_QUIET_AFTER), Verdict::Retire { read: true });
    }

    #[test]
    fn a_first_line_followed_by_a_pause_is_still_a_subtitle() {
        let gone = |silent| Told {
            lines: 1,
            silent,
            standing: false,
            blank: silent,
        };
        let found = |told| verdict(AreaOrigin::Found, told, false);
        assert_eq!(found(gone(UNCHANGED_AFTER * 2)), Verdict::Stay);
        let repeated = Told {
            blank: Duration::ZERO,
            ..gone(FOUND_QUIET_AFTER)
        };
        assert_eq!(found(repeated), Verdict::Retire { read: true });
        assert_eq!(
            found(gone(FOUND_QUIET_AFTER)),
            Verdict::Retire { read: true }
        );
    }

    #[test]
    fn a_drawn_area_is_asked_about_and_never_removed() {
        let drawn = |lines, silent| verdict(AreaOrigin::Drawn, told(lines, silent), false);
        assert_eq!(drawn(0, FOUND_QUIET_AFTER), Verdict::Stay);
        assert_eq!(drawn(0, DRAWN_QUIET_AFTER), Verdict::Ask);
        assert_eq!(drawn(9, DRAWN_QUIET_AFTER), Verdict::Ask);
    }

    #[test]
    fn a_drawn_area_still_reading_text_is_not_asked_about() {
        // Lines that repeat earlier ones are not new, but the area is in use.
        let reading = Told {
            lines: 4,
            silent: DRAWN_QUIET_AFTER * 2,
            standing: true,
            blank: Duration::from_secs(1),
        };
        assert_eq!(verdict(AreaOrigin::Drawn, reading, false), Verdict::Stay);
    }

    #[test]
    fn an_area_yet_to_show_a_second_line_gives_way_before_a_proven_one() {
        assert!(!may_give_way(1, Duration::from_secs(4)));
        assert!(may_give_way(1, UNPROVEN_GIVES_WAY_AFTER));
        assert!(!may_give_way(4, UNPROVEN_GIVES_WAY_AFTER));
        assert!(may_give_way(4, GIVES_WAY_AFTER));
    }

    #[test]
    fn a_scan_is_paced_by_what_it_can_still_do() {
        let secs = Duration::from_secs;
        let none = || std::iter::empty();
        assert_eq!(watch_for(0, false, none()), Watch::Searching);
        // The user's two areas leave room for found ones.
        assert_eq!(watch_for(2, false, none()), Watch::Looking);
        // Six areas, all the user's: nothing a scan finds can be added.
        assert_eq!(watch_for(6, true, none()), Watch::Closed);
        let busy = [(secs(3), secs(90)), (secs(8), secs(200))];
        assert_eq!(watch_for(2, true, busy.into_iter()), Watch::Following);
        // A quiet found area may have to give way; a young one is still fitted.
        let quiet = [(secs(3), secs(90)), (secs(25), secs(200))];
        assert_eq!(watch_for(2, true, quiet.into_iter()), Watch::Looking);
        let young = [(secs(3), secs(30))];
        assert_eq!(watch_for(1, true, young.into_iter()), Watch::Looking);
    }
}
