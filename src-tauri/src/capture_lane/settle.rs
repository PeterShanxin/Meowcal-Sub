//! When an area is shown, and when it goes.
//!
//! An area Meowcal found is read and translated from the start, but it is
//! shown only once its text has changed: a subtitle is replaced by the next
//! one, and a title, a menu or a watermark is not. An area whose text never
//! changes is taken away without a word, and so is a shown one whose
//! subtitles stopped. Only an area the user drew is asked about.

use super::Lane;
use crate::app_state::AppState;
use crate::capture_area_commands::{suggest, AreaSuggestion};
use crate::capture_areas::{AreaId, AreaOrigin, AreaSet};
use crate::ocr::scout::same_text;
use crate::sync_utils::lock_or_recover;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tracing::info;

/// A found area that never read a line was a wrong guess.
const WRONG_GUESS_AFTER: Duration = Duration::from_secs(12);
/// A pending area whose one line has stood this long is not a subtitle.
const UNCHANGED_AFTER: Duration = Duration::from_secs(20);
/// A shown found area whose subtitles stopped this long ago is removed.
/// Meowcal finds it again when they come back.
const FOUND_QUIET_AFTER: Duration = Duration::from_secs(60);
/// A shown found area this long silent gives its place to a new subtitle
/// when every place is taken.
const GIVES_WAY_AFTER: Duration = Duration::from_secs(15);
/// A drawn area this long without subtitles is worth asking the user about.
const DRAWN_QUIET_AFTER: Duration = Duration::from_secs(90);

/// What to do about an area now.
#[derive(Debug, PartialEq, Eq)]
enum Verdict {
    Stay,
    /// A pending area turned out to be a subtitle.
    Show,
    /// Remove a found area, remembering the last line it read. An area that
    /// read none is not found again at that spot in this session.
    Retire(Option<String>),
    /// Ask the user whether a drawn area is still needed.
    Ask,
}

impl Lane {
    /// A new line was read here.
    pub(super) fn heard(&mut self, text: &str, at: Instant) {
        if self.pending {
            match &self.first {
                None => self.first = Some((text.to_owned(), at)),
                Some((first, _)) => self.changed |= !same_text(first, text),
            }
        }
        self.last_line = Some(text.to_owned());
    }

    fn silent(&self, now: Instant) -> Duration {
        now.saturating_duration_since(self.spoke_at.unwrap_or(self.since))
    }

    /// `kept` is true when the user gave the area's plate a place or merged
    /// it; such an area is not removed behind their back. `glimpse` is the
    /// line an earlier found area read at this spot.
    fn verdict(&mut self, now: Instant, kept: bool, glimpse: Option<&str>) -> Verdict {
        let silent = self.silent(now);
        if !self.pending {
            let verdict = shown_verdict(self.origin, self.spoke_at.is_some(), silent, kept);
            return match verdict {
                Verdict::Ask if std::mem::replace(&mut self.asked, true) => Verdict::Stay,
                Verdict::Retire(_) => Verdict::Retire(self.last_line.clone()),
                verdict => verdict,
            };
        }
        let Some((first, at)) = &self.first else {
            return if silent >= WRONG_GUESS_AFTER {
                Verdict::Retire(None)
            } else {
                Verdict::Stay
            };
        };
        pending_verdict(
            first,
            self.changed,
            now.saturating_duration_since(*at),
            glimpse,
        )
    }
}

/// A pending area that has read `first`, `waited` ago.
fn pending_verdict(first: &str, changed: bool, waited: Duration, glimpse: Option<&str>) -> Verdict {
    let new_here = glimpse.is_some_and(|earlier| !same_text(earlier, first));
    if changed || new_here {
        Verdict::Show
    } else if glimpse.is_some() || waited >= UNCHANGED_AFTER {
        Verdict::Retire(Some(first.to_owned()))
    } else {
        Verdict::Stay
    }
}

/// What a silence of `silent` means for a shown area; a drawn area is asked
/// about once, which the caller tracks.
fn shown_verdict(origin: AreaOrigin, spoke: bool, silent: Duration, kept: bool) -> Verdict {
    match origin {
        AreaOrigin::Found if kept => Verdict::Stay,
        AreaOrigin::Found if !spoke && silent >= WRONG_GUESS_AFTER => Verdict::Retire(None),
        AreaOrigin::Found if silent >= FOUND_QUIET_AFTER => Verdict::Retire(None),
        AreaOrigin::Drawn if silent >= DRAWN_QUIET_AFTER => Verdict::Ask,
        _ => Verdict::Stay,
    }
}

/// The shown found area that has been silent longest, when that is long
/// enough to give its place away.
fn gives_way(lanes: &[Lane], areas: &AreaSet, now: Instant) -> Option<(AreaId, Option<String>)> {
    lanes
        .iter()
        .filter(|lane| {
            lane.origin == AreaOrigin::Found
                && !lane.pending
                && !areas.is_kept(lane.id)
                && lane.silent(now) >= GIVES_WAY_AFTER
        })
        .max_by_key(|lane| lane.silent(now))
        .map(|lane| (lane.id, lane.last_line.clone()))
}

/// Show the pending areas that proved to be subtitles, remove the found
/// areas that did not or whose subtitles are gone, and ask about a drawn
/// area that has shown none for a long time.
pub(crate) fn settle(app: &AppHandle, lanes: &mut [Lane], now: Instant) {
    let state = app.state::<AppState>();
    for index in 0..lanes.len() {
        let (id, verdict) = {
            let lane = &mut lanes[index];
            let (kept, glimpse) = {
                let areas = lock_or_recover(&state.areas);
                let glimpse = areas.glimpse(lane.region).map(str::to_owned);
                (areas.is_kept(lane.id), glimpse)
            };
            (lane.id, lane.verdict(now, kept, glimpse.as_deref()))
        };
        let mut areas = lock_or_recover(&state.areas);
        match verdict {
            Verdict::Stay => {}
            Verdict::Show => {
                if !areas.confirm(id) {
                    if let Some((stale, line)) = gives_way(lanes, &areas, now) {
                        info!(area = stale, "Found subtitle area gave its place away");
                        areas.retire_found(stale, line, now);
                        areas.confirm(id);
                    }
                }
            }
            Verdict::Retire(line) => {
                info!(
                    area = id,
                    read = line.is_some(),
                    "Found subtitle area retired"
                );
                areas.retire_found(id, line, now);
            }
            Verdict::Ask => suggest(app, AreaSuggestion::QuietArea { id }),
        }
    }
    // With every place taken no new spot can even be tried, so the found
    // area silent longest makes room for one.
    let mut areas = lock_or_recover(&state.areas);
    if areas.is_full() {
        if let Some((stale, line)) = gives_way(lanes, &areas, now) {
            info!(area = stale, "Found subtitle area made room");
            areas.retire_found(stale, line, now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_found_area_the_user_placed_or_merged_is_never_removed() {
        let long = FOUND_QUIET_AFTER * 2;
        for spoke in [false, true] {
            assert_eq!(
                shown_verdict(AreaOrigin::Found, spoke, long, true),
                Verdict::Stay
            );
        }
    }

    #[test]
    fn an_untouched_found_area_goes_when_it_never_spoke_or_fell_silent() {
        let found = |spoke, silent| shown_verdict(AreaOrigin::Found, spoke, silent, false);
        assert_eq!(found(false, WRONG_GUESS_AFTER), Verdict::Retire(None));
        assert_eq!(found(true, WRONG_GUESS_AFTER), Verdict::Stay);
        assert_eq!(found(true, FOUND_QUIET_AFTER), Verdict::Retire(None));
        assert_eq!(
            shown_verdict(AreaOrigin::Drawn, false, DRAWN_QUIET_AFTER, false),
            Verdict::Ask
        );
    }

    #[test]
    fn a_pending_area_is_shown_only_when_its_text_changes() {
        let soon = Duration::from_secs(2);
        assert_eq!(
            pending_verdict("Main menu", false, soon, None),
            Verdict::Stay
        );
        assert_eq!(
            pending_verdict("Main menu", true, soon, None),
            Verdict::Show
        );
        assert_eq!(
            pending_verdict("Main menu", false, UNCHANGED_AFTER, None),
            Verdict::Retire(Some("Main menu".into()))
        );
    }

    #[test]
    fn a_spot_that_showed_another_line_before_is_a_subtitle_that_comes_and_goes() {
        let soon = Duration::from_secs(1);
        assert_eq!(
            pending_verdict(
                "Where are you going?",
                false,
                soon,
                Some("We still have time")
            ),
            Verdict::Show
        );
        // The same words again are the same title or watermark.
        assert_eq!(
            pending_verdict("Main menu", false, soon, Some("Main  menu")),
            Verdict::Retire(Some("Main menu".into()))
        );
    }
}
