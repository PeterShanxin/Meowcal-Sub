use super::*;

fn at(text: &str, x: f32) -> (String, LineBox) {
    (text.into(), sign(x).1)
}

fn with_proven_sign() -> BandTracker {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    play(&mut tracker, 10, 0, |cue, _| {
        cue.map(centred).into_iter().chain([sign(20.0)]).collect()
    });
    tracker
}

#[test]
fn a_reply_repeated_on_the_other_side_is_still_dialogue() {
    let mut lost = Vec::new();
    for (from, to) in [(20.0, 1360.0), (1360.0, 20.0)] {
        for with_line in [false, true] {
            let mut tracker = BandTracker::new(REGION, INTERVAL);
            let mut heard = false;
            for step in 0..16 {
                let mut reply = at("No", if step < 8 { from } else { to });
                reply.1.width = 60.0;
                let mut lines = vec![reply];
                if step < 8 {
                    lines.push(at("Are you sure?", 620.0));
                } else if with_line {
                    lines.push(at("Stay here.", 620.0));
                }
                let text = read(&mut tracker, &lines, step * INTERVAL);
                heard |= step >= 8 && text.contains("No");
            }
            if !heard {
                lost.push((to, with_line));
            }
        }
    }
    assert!(lost.is_empty(), "lost replies (x, with line): {lost:?}");
}

// The sign has only been on screen for two seconds when it moves.
fn held_after_switch(gap: u64, width: f32, region: f32, misreads: u64) -> Vec<usize> {
    let mut tracker = BandTracker::new(region, INTERVAL);
    let initial = [sign(20.0), at(CUES[0], 620.0)];
    for step in 0..8 {
        read(&mut tracker, &initial, step * INTERVAL);
    }
    for step in 8..8 + gap {
        read(&mut tracker, &[], step * INTERVAL);
    }
    let mut held = Vec::new();
    for (index, &cue) in CUES[1..4].iter().enumerate() {
        let mut shown = false;
        for step in 0..8 {
            let offset = index as u64 * 8 + step;
            let text = if offset < misreads {
                "SkyVlew TV"
            } else {
                MARK
            };
            let mut label = at(text, 1420.0 - width);
            label.1.width = width;
            let lines = [at(cue, 620.0), label];
            let at_ms = (8 + gap + offset) * INTERVAL;
            shown |= read(&mut tracker, &lines, at_ms).contains(cue);
        }
        if !shown {
            held.push(index + 1);
        }
    }
    held
}

#[test]
fn a_fade_before_the_switch_keeps_every_centre_line() {
    let lost: Vec<_> = [1, 2, 3, 4, 5, 6, 7, 8, 12]
        .into_iter()
        .map(|gap| (gap, held_after_switch(gap, 200.0, REGION, 0)))
        .filter(|(_, held)| !held.is_empty())
        .collect();
    assert!(lost.is_empty(), "blank readings and held lines: {lost:?}");
}

#[test]
fn a_first_switch_misread_keeps_every_centre_line() {
    for misreads in [1, 8, 24] {
        let held = held_after_switch(0, 200.0, REGION, misreads);
        assert!(held.is_empty(), "{misreads} misreads held {held:?}");
    }
}

#[test]
fn a_narrower_sign_keeps_every_centre_line() {
    assert!(held_after_switch(0, 150.0, REGION, 0).is_empty());
}

#[test]
fn a_wider_capture_keeps_every_centre_line() {
    assert!(held_after_switch(0, 200.0, 1660.0, 0).is_empty());
}

#[test]
fn earlier_switches_do_not_mute_a_later_line_without_a_sign() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let mut shown = Vec::new();
    let script = [0, 1, 2, 3, 4, 4, 5];
    for step in 0..56 {
        let cue = CUES[script[step / 8]];
        let mut lines = vec![at(cue, 620.0)];
        if step < 32 {
            lines.push(sign(if step / 8 % 2 == 0 { 20.0 } else { 1220.0 }));
        }
        let text = read(&mut tracker, &lines, step as u64 * INTERVAL);
        if step >= 48 && text == cue {
            shown.push(step);
        }
    }
    // The first reading confirms on the next sample.
    assert_eq!(shown, (49..56).collect::<Vec<_>>());
}

#[test]
fn a_proven_sign_can_fade_while_dialogue_continues() {
    let mut failed = Vec::new();
    for gap in [0, 1, 2, 3, 4, 6, 8, 12] {
        let mut tracker = with_proven_sign();
        let (cues, gaps) = play(&mut tracker, 10, 30_000, |cue, step| {
            cue.map(centred)
                .into_iter()
                .chain((step >= gap).then(|| sign(1220.0)))
                .collect()
        });
        let held: Vec<_> = (0..10).filter(|&i| cues[i].is_empty()).collect();
        let clean = cues
            .iter()
            .enumerate()
            .all(|(i, shown)| shown.iter().all(|s| s == CUES[i % CUES.len()]))
            && gaps.iter().all(Vec::is_empty);
        if !held.is_empty() || !clean {
            failed.push((gap, held, clean));
        }
    }
    assert!(failed.is_empty(), "gap, held, clean: {failed:?}");
}

#[test]
fn a_proven_sign_is_remembered_for_one_position_window() {
    // The last sighting was at 29.75 s. Blank readings do not renew it.
    for (at_ms, remembered) in [(44_750, true), (45_000, false)] {
        let mut tracker = with_proven_sign();
        for t in (30_000..at_ms).step_by(250) {
            read(&mut tracker, &[], t);
        }
        let lines = [centred("Turn around."), sign(1220.0)];
        read(&mut tracker, &lines, at_ms);
        let text = read(&mut tracker, &lines, at_ms + INTERVAL);
        assert!(text.contains("Turn around."));
        assert_eq!(text.contains(MARK), !remembered);
    }
}

#[test]
fn a_proven_sign_does_not_hide_a_differently_sized_line_or_a_mention() {
    let mut narrow = sign(1220.0);
    narrow.1.width = 100.0;
    let mention = "SkyView TV!";
    for (lines, expected) in [
        (vec![narrow], MARK),
        (vec![at(mention, 600.0), sign(1220.0)], mention),
    ] {
        let mut tracker = with_proven_sign();
        read(&mut tracker, &lines, 30_000);
        assert_eq!(read(&mut tracker, &lines, 30_250), expected);
    }
}

#[test]
fn a_moving_scoreboard_still_scatters() {
    for moving_number in [false, true] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        for step in 0..=41 {
            let side = if step / 8 % 2 == 0 { 20.0 } else { 1220.0 };
            let round = format!("Round {:02}", step / 8 + 1);
            let (label, centre) = if moving_number {
                (round.as_str(), CUES[(step / 8) as usize])
            } else {
                ("SERVE", round.as_str())
            };
            let lines = [at(label, side), at(centre, 620.0)];
            read(&mut tracker, &lines, step * INTERVAL);
        }
        assert_eq!(tracker.verdicts()[0].1, Verdict::Scattered);
    }
}

#[test]
fn the_first_dialogue_arrives_as_the_sign_moves() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    for step in 0..4 {
        read(&mut tracker, &[sign(20.0)], step * INTERVAL);
    }
    let (cues, gaps) = play(&mut tracker, 10, 1_000, |cue, _| {
        cue.map(centred).into_iter().chain([sign(1220.0)]).collect()
    });
    for (index, shown) in cues.iter().enumerate() {
        let cue = CUES[index % CUES.len()];
        assert!(shown.iter().any(|text| text.contains(cue)), "cue {index}");
    }
    assert!(cues[0].iter().any(|text| text.contains(MARK)));
    assert!(gaps[7..].iter().all(Vec::is_empty));
}

#[test]
fn only_dialogue_is_forwarded_after_a_sign_crosses_the_row() {
    // Start just before the move, move in a gap, or cross a line in progress.
    for moved_at in [4, 10, 118, 124] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        for step in 0..240 {
            let cue = (step % 12 < 8).then_some(CUES[step / 12 % CUES.len()]);
            let x = if step < moved_at { 1220.0 } else { 20.0 };
            let lines: Vec<_> = cue.map(centred).into_iter().chain([sign(x)]).collect();
            let text = read(&mut tracker, &lines, step as u64 * INTERVAL);
            if step >= moved_at && moved_at >= 80 {
                assert!(
                    text.is_empty() || Some(text.as_str()) == cue,
                    "{step}: {text}"
                );
            }
            if step >= moved_at && step % 12 == 7 {
                assert!(text.contains(cue.unwrap()), "move {moved_at}, step {step}");
            }
        }
    }
}

#[test]
fn a_misread_sign_can_cross_back_to_back_lines() {
    let mut tracker = with_proven_sign();
    for step in 0..160 {
        let mut label = sign(if step < 80 { 20.0 } else { 1220.0 });
        if step % 2 == 0 {
            label.0 = "SkyVlew TV".into();
        }
        let cue = CUES[step / 8 % CUES.len()];
        let text = read(
            &mut tracker,
            &[centred(cue), label],
            30_000 + step as u64 * INTERVAL,
        );
        if step >= 80 && step % 8 != 0 {
            assert_eq!(text, cue, "step {step}");
        }
    }
}

#[test]
fn a_sign_switching_every_twenty_seconds_keeps_both_subtitle_lines_clear() {
    let frame = |cue: Option<&str>, step: usize| {
        let label = sign(if step / 80 % 2 == 0 { 20.0 } else { 1220.0 });
        let mut lines = vec![label];
        if let Some(line) = cue {
            let mut first = centred(CUES[(step / 12 + 1) % CUES.len()]);
            first.1.y -= 60.0;
            lines.extend([first, centred(line)]);
        }
        lines
    };
    let mut fresh = BandTracker::new(REGION, INTERVAL);
    let (unproven, _) = play(&mut fresh, 40, 0, frame);
    let (cues, gaps) = play(&mut with_proven_sign(), 40, 30_000, frame);
    for index in 0..40 {
        let lower = CUES[index % CUES.len()];
        let upper = CUES[(index + 1) % CUES.len()];
        assert!(
            unproven[index]
                .iter()
                .any(|s| s.contains(lower) && s.contains(upper)),
            "cold start, cue {index}"
        );
        let expected = format!("{upper} {lower}");
        assert!(!cues[index].is_empty(), "cue {index} was held");
        assert!(
            cues[index].iter().all(|text| text == &expected),
            "cue {index}: {:?}",
            cues[index]
        );
    }
    assert!(gaps.iter().all(Vec::is_empty), "{gaps:?}");
}

#[test]
fn a_channel_name_in_the_dialogue_or_at_both_ends_is_still_read() {
    for x in [600.0, 1220.0] {
        let mut tracker = with_proven_sign();
        let mut lines = vec![sign(x)];
        if x == 1220.0 {
            lines.push(sign(20.0));
        }
        let shown = (0..8).any(|step| read(&mut tracker, &lines, 30_000 + step * INTERVAL) == MARK);
        assert!(shown, "channel name at {x} was lost");
    }
}

#[test]
fn a_different_size_or_an_occupied_destination_means_a_new_line() {
    for occupied in [false, true] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        for step in 0..8 {
            let mut lines = vec![sign(20.0), centred("Please wait.")];
            if occupied {
                lines.push(("Station".into(), sign(1220.0).1));
            }
            read(&mut tracker, &lines, step * INTERVAL);
        }
        let mut name = sign(1220.0);
        if !occupied {
            name.1.width = 100.0;
            name.1.x = 1320.0;
        }
        let lines = [centred("Go ahead."), name];
        assert!((8..16).any(|step| read(&mut tracker, &lines, step * INTERVAL).contains(MARK)));
    }
}

// A reader can split a sentence into two boxes. The same short word can
// appear on either side of the other words without being a channel logo.
#[test]
fn a_word_changing_ends_inside_a_subtitle_stays_part_of_it() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    for step in 0..16 {
        let mut word = centred("Please");
        word.1.x = if step < 8 { 490.0 } else { 790.0 };
        let mut lines = [word, centred("wait")];
        lines.sort_by(|a, b| a.1.x.total_cmp(&b.1.x));
        let text = read(&mut tracker, &lines, step * INTERVAL);
        if step == 15 {
            assert_eq!(text, "wait Please");
        }
    }
}

#[test]
fn changing_credit_names_beside_a_role_still_scatter() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    for step in 0..160 {
        let mut name = sign(if step / 4 % 2 == 0 { 20.0 } else { 1220.0 });
        name.0 = format!("Player {}", step / 4);
        let text = read(&mut tracker, &[centred("Cast"), name], step * INTERVAL);
        if step >= 40 {
            assert!(text.is_empty(), "step {step}: {text}");
        }
    }
}

#[test]
fn a_moving_sign_does_not_make_wandering_dialogue_hold_position() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    for step in 0..240 {
        let mut line = centred(CUES[step / 8 % CUES.len()]);
        line.1.width = 160.0;
        line.1.x = if step / 8 % 2 == 0 { 240.0 } else { 1040.0 };
        let x = if step / 20 % 2 == 0 { 20.0 } else { 1220.0 };
        let text = read(&mut tracker, &[line, sign(x)], step as u64 * INTERVAL);
        if step >= 60 {
            assert!(text.is_empty(), "step {step}: {text}");
        }
    }
}

#[test]
fn scene_text_without_dialogue_stays_held_after_warmup() {
    for scene in ["same sign", "ticker", "scroll", "menu"] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        for step in 0..160 {
            let x = if step / 8 % 2 == 0 { 20.0 } else { 1220.0 };
            let mut line = sign(x);
            match scene {
                "ticker" => line.1.x = 1220.0 - (step * 43 % 1200) as f32,
                "scroll" => line.0 = format!("Chapter {step}"),
                "menu" => line = centred("Next page"),
                _ => {}
            }
            let text = read(&mut tracker, &[line], step * INTERVAL);
            if step >= 40 {
                assert!(text.is_empty(), "{scene} at {step}: {text}");
            }
        }
        if scene == "same sign" {
            assert_eq!(tracker.verdicts()[0].1, Verdict::Scattered);
        }
    }
}
