use super::*;

/// No further readings since the last new line.
fn told(lines: u32, silent: Duration) -> Told {
    Told {
        lines,
        silent,
        standing: true,
        blank: silent,
        waited: silent,
        playing: Duration::ZERO,
    }
}

#[test]
fn a_paused_second_line_keeps_its_found_area_until_a_minute_without_text() {
    let paused = Told {
        blank: Duration::ZERO,
        ..told(2, Duration::from_secs(120))
    };
    let found = |told| verdict(AreaOrigin::Found, told, false);
    assert_eq!(found(paused), Verdict::Stay);
    let gone = |seconds| Told {
        silent: paused.silent + Duration::from_secs(seconds),
        waited: paused.silent + Duration::from_secs(seconds),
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
        standing: false,
        ..told(1, silent)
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
        blank: Duration::from_secs(1),
        ..told(4, DRAWN_QUIET_AFTER * 2)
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

#[test]
fn a_film_paused_on_its_first_subtitle_keeps_the_area_for_a_while() {
    // Paused twelve seconds after the line came up, and left for `waited`.
    let paused = |waited| Told {
        waited,
        blank: Duration::ZERO,
        ..told(1, Duration::from_secs(12))
    };
    let found = |told| verdict(AreaOrigin::Found, told, false);
    assert_eq!(found(paused(Duration::from_secs(300))), Verdict::Stay);
    assert_eq!(
        found(paused(STATIC_TEXT_AFTER)),
        Verdict::Retire { read: true }
    );
}

#[test]
fn text_that_stands_while_the_film_plays_on_is_not_a_subtitle() {
    let watermark = |playing| Told {
        blank: Duration::ZERO,
        playing,
        ..told(2, FOUND_QUIET_AFTER)
    };
    let found = |told| verdict(AreaOrigin::Found, told, false);
    assert_eq!(
        found(watermark(FOUND_QUIET_AFTER)),
        Verdict::Retire { read: true }
    );
    // Nobody saw the picture move: it may be a pause.
    assert_eq!(found(watermark(Duration::ZERO)), Verdict::Stay);
    // A chorus repeats its lines, with blank moments between them.
    let chorus = Told {
        standing: false,
        ..watermark(FOUND_QUIET_AFTER)
    };
    assert_eq!(found(chorus), Verdict::Stay);
}
