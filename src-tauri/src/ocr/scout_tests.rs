use super::*;

const WIDTH: i32 = 1600;
const HEIGHT: i32 = 900;

fn line(text: &str, x: f32, y: f32, width: f32, height: f32) -> ScoutLine {
    ScoutLine {
        text: text.to_owned(),
        x,
        y,
        width,
        height,
    }
}

/// A line centred on the screen's centre line.
fn centred(text: &str, y: f32, width: f32) -> ScoutLine {
    line(text, (WIDTH as f32 - width) / 2.0, y, width, 36.0)
}

fn holds(region: CaptureRegion, line: &ScoutLine) -> bool {
    region.x as f32 <= line.x
        && region.y as f32 <= line.y
        && (region.x + region.width) as f32 >= line.x + line.width
        && (region.y + region.height) as f32 >= line.y + line.height
}

#[test]
fn a_centred_line_low_on_the_screen_is_proposed_at_first_sight() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let subtitle = centred("I never said it would be easy", 780.0, 520.0);
    let found = scout.observe(std::slice::from_ref(&subtitle), 0);
    assert_eq!(found.len(), 1);
    let region = found[0].region;
    assert!(holds(region, &subtitle));
    assert_eq!(
        region.x + region.width / 2,
        WIDTH / 2,
        "a centred subtitle gets a centred area, so a longer line still fits"
    );
    assert!(region.width as f32 >= 0.6 * WIDTH as f32);
    assert!(
        subtitle.y - region.y as f32 >= 36.0,
        "a second line above the first must fit"
    );
    assert!(!found[0].lively);
}

#[test]
fn page_text_that_never_changes_is_never_proposed() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let page = [
        line("Settings and privacy", 80.0, 120.0, 300.0, 30.0),
        line("Recommended for you", 80.0, 400.0, 320.0, 30.0),
    ];
    for scan in 0..12 {
        assert!(scout.observe(&page, scan * 1_000).is_empty());
    }
}

#[test]
fn text_replaced_in_place_is_proposed_wherever_it_is() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let first = line("Where are you going tonight", 90.0, 60.0, 420.0, 34.0);
    let second = line("I have not decided yet", 90.0, 60.0, 360.0, 34.0);
    let between = line("Then come along with us", 90.0, 60.0, 300.0, 34.0);
    assert!(scout.observe(std::slice::from_ref(&first), 0).is_empty());
    // Text set from the left has to be replaced twice to count as a subtitle.
    assert!(scout.observe(&[between], 2_000).is_empty());
    let found = scout.observe(std::slice::from_ref(&second), 4_000);
    assert_eq!(found.len(), 1);
    assert!(found[0].lively);
    assert!(holds(found[0].region, &first) && holds(found[0].region, &second));
    assert!(
        (found[0].region.y + found[0].region.height) as f32 - (second.y + second.height) >= 36.0,
        "near the top edge the second line grows downward"
    );
}

#[test]
fn a_centred_line_that_stays_the_same_stops_being_proposed() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let heading = [centred("Welcome to the documentation", 600.0, 500.0)];
    let proposed: Vec<bool> = (0..6)
        .map(|scan| !scout.observe(&heading, scan * 1_000).is_empty())
        .collect();
    assert_eq!(proposed, [true, true, true, false, false, false]);
}

#[test]
fn a_scroll_that_changes_every_line_at_once_proves_nothing() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let page = |offset: usize| -> Vec<ScoutLine> {
        (0..6)
            .map(|row| {
                line(
                    &format!("Paragraph number {} of the article", row + offset),
                    80.0,
                    100.0 + 60.0 * row as f32,
                    500.0,
                    30.0,
                )
            })
            .collect()
    };
    assert!(scout.observe(&page(0), 0).is_empty());
    assert!(scout.observe(&page(6), 1_000).is_empty());
    assert!(scout.observe(&page(12), 2_000).is_empty());
}

#[test]
fn clocks_and_counters_are_not_subtitles() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    for second in 0..6u64 {
        let readout = [
            line(
                &format!("0:{:02} / 12:34", second),
                40.0,
                850.0,
                140.0,
                24.0,
            ),
            centred(&format!("12:0{second}"), 700.0, 120.0),
        ];
        assert!(scout.observe(&readout, second * 1_000).is_empty());
    }
}

#[test]
fn two_stacked_lines_are_one_area() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let cue = [
        centred("If you look closely at the map", 740.0, 520.0),
        centred("you can see the river", 782.0, 380.0),
    ];
    let found = scout.observe(&cue, 0);
    assert_eq!(found.len(), 1);
    assert!(holds(found[0].region, &cue[0]) && holds(found[0].region, &cue[1]));
}

#[test]
fn subtitles_at_the_top_and_the_bottom_are_two_areas_and_the_lively_one_leads() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    scout.observe(
        &[
            centred("first line below", 780.0, 400.0),
            line("上面的第一句字幕", 500.0, 60.0, 400.0, 36.0),
        ],
        0,
    );
    let found = scout.observe(
        &[
            centred("first line below", 780.0, 400.0),
            line("换成了另外一句更长的话", 450.0, 60.0, 500.0, 36.0),
        ],
        1_500,
    );
    assert_eq!(found.len(), 2);
    assert!(found[0].lively && found[0].region.y < 100);
    assert!(!found[1].lively && found[1].region.y > 600);
}

#[test]
fn text_that_moved_far_does_not_stretch_one_area_over_the_screen() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    for (scan, y) in [300.0f32, 340.0, 380.0, 420.0, 460.0, 500.0]
        .into_iter()
        .enumerate()
    {
        let crawl = [line(
            &format!("Credit line number {scan} here"),
            500.0,
            y,
            500.0,
            30.0,
        )];
        for candidate in scout.observe(&crawl, scan as u64 * 1_000) {
            assert!(candidate.region.height as f32 <= 8.0 * 30.0);
        }
    }
}

#[test]
fn a_misread_character_is_the_same_line_and_a_new_sentence_is_not() {
    assert!(same_text(
        "I never said it would be easy.",
        "I never said it wou1d be easy"
    ));
    assert!(same_text("你好， 世界", "你好,世界"));
    assert!(!same_text(
        "I never said it would be easy",
        "That is not what I meant"
    ));
    assert!(!same_text("好", "不"));
}

#[test]
fn text_in_another_script_is_never_a_subtitle() {
    let mut scout = Scout::new(WIDTH, HEIGHT).reading(Some("Latn".into()));
    // A settings window in the user's own language, changing as they click.
    for (scan, text) in [
        "翻译模型 在这台电脑上翻译",
        "确认下载内容 共需下载",
        "额外字幕包 可选",
    ]
    .iter()
    .enumerate()
    {
        let found = scout.observe(
            &[line(text, 1300.0, 500.0, 300.0, 30.0)],
            scan as u64 * 1500,
        );
        assert!(found.is_empty(), "{text} is not English");
    }
    // The same place in the source language is a subtitle like any other.
    let mut scout = Scout::new(WIDTH, HEIGHT).reading(Some("Hans".into()));
    scout.observe(
        &[line(
            "翻译模型 在这台电脑上翻译",
            1300.0,
            500.0,
            300.0,
            30.0,
        )],
        0,
    );
    let found = scout.observe(
        &[line(
            "确认下载内容 共需下载这些",
            1250.0,
            500.0,
            400.0,
            30.0,
        )],
        1500,
    );
    assert_eq!(found.len(), 1);
}

#[test]
fn a_script_the_table_does_not_know_filters_nothing() {
    let mut scout = Scout::new(WIDTH, HEIGHT).reading(Some("Zzzz".into()));
    scout.observe(&[line("First line here", 1300.0, 300.0, 300.0, 30.0)], 0);
    let found = scout.observe(&[line("Another one now", 1260.0, 300.0, 380.0, 30.0)], 1500);
    assert_eq!(found.len(), 1);
}

#[test]
fn a_label_that_flickers_is_not_a_replaced_subtitle() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let reads = [
        "GPU acceleration latency 0.5 seconds",
        "GPU acceleration latency 1.6 seconds now",
        "GPU acceleration latency 1.7 seconds",
        "GPU acceleration, latency 0.8 second",
    ];
    for (scan, text) in reads.iter().enumerate() {
        let found = scout.observe(
            &[line(text, 1300.0, 300.0, 420.0, 30.0)],
            scan as u64 * 1500,
        );
        assert!(found.is_empty(), "{text} is the same label, read again");
    }
}

#[test]
fn a_block_that_loses_a_line_or_counts_is_not_a_replaced_subtitle() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let meter = |text: &str| line(text, 1250.0, 10.0, 300.0, 22.0);
    let logo = line("MEOW TV", 1340.0, 34.0, 120.0, 24.0);
    let scans: [Vec<ScoutLine>; 4] = [
        vec![meter("FPS 60 GPU 41 CPU 12 Latency 8"), logo.clone()],
        vec![logo.clone()],
        vec![meter("FPS 144 GPU 97 CPU 55 Latency 21"), logo.clone()],
        vec![meter("FPS 30 GPU 5 CPU 3 Latency 2")],
    ];
    for (scan, lines) in scans.iter().enumerate() {
        let found = scout.observe(lines, scan as u64 * 1500);
        assert!(found.is_empty(), "scan {scan} is still the same readout");
    }
}

#[test]
fn a_subtitle_centred_in_a_window_gets_an_area_centred_on_it() {
    // A video in a window on the left half of the screen.
    let about = |text: &str, width: f32| line(text, 480.0 - width / 2.0, 700.0, width, 36.0);
    let mut scout = Scout::new(WIDTH, HEIGHT);
    scout.observe(&[about("Stay close and follow me", 380.0)], 0);
    let found = scout.observe(&[about("Did you bring the tickets with you", 520.0)], 2_000);
    assert_eq!(found.len(), 1);
    assert!(found[0].subtitle_like);
    let region = found[0].region;
    assert!((region.x + region.width / 2 - 480).abs() <= 2, "{region:?}");
    assert!(holds(
        region,
        &about("A longer line than any of the ones before", 640.0)
    ));
}

#[test]
fn text_that_keeps_its_left_edge_gets_room_to_its_right() {
    let from_left = |text: &str, width: f32| line(text, 200.0, 700.0, width, 36.0);
    let mut scout = Scout::new(WIDTH, HEIGHT);
    scout.observe(&[from_left("Stay close and follow me", 380.0)], 0);
    scout.observe(&[from_left("Nobody saw us leave", 300.0)], 2_000);
    let found = scout.observe(
        &[from_left("Did you bring the tickets with you", 520.0)],
        4_000,
    );
    assert_eq!(found.len(), 1);
    assert!(!found[0].subtitle_like);
    let region = found[0].region;
    assert!(region.x >= 150, "{region:?}");
    assert!(holds(
        region,
        &from_left("A longer line than any of the ones before", 640.0)
    ));
}

#[test]
fn a_menu_that_reads_a_little_differently_each_time_has_not_changed() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let readings = ["主选三 主选四", "主选四 12 备选", "主选三 主选四 备选"];
    for (scan, reading) in readings.iter().cycle().take(9).enumerate() {
        let lines = [line(reading, 1560.0, 260.0, 300.0, 30.0)];
        let found = scout.observe(&lines, scan as u64 * 1_000);
        assert!(found.is_empty(), "scan {scan}: {found:?}");
    }
    assert!(!fresh(
        "主选三 主选四\n主选四 12 备选",
        "主选三 主选四 备选"
    ));
    assert!(fresh("主选三 主选四\n主选四 12 备选", "你到底去哪里了"));
    assert!(!fresh("Play Episode 2", "Episode 2 Play"));
    assert!(fresh(
        "Play Episode 2\nNext up",
        "Where have you been all this time?"
    ));
}

#[test]
fn an_area_narrows_once_long_lines_are_behind_it() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let long = [
        "第一句很长很长很长很长很长的字幕",
        "又一句同样很长很长很长很长的话",
    ];
    let short = ["你来了", "是的呢", "走吧", "好的呀", "再见了", "明天见"];
    let mut at = 0;
    let mut wide = 0;
    for text in long {
        let found = scout.observe(&[centred(text, 800.0, 1200.0)], at);
        wide = found
            .first()
            .map_or(wide, |candidate| candidate.region.width);
        at += 3_000;
    }
    let mut last = None;
    for text in short.iter().cycle().take(24) {
        last = scout.observe(&[centred(text, 800.0, 260.0)], at).pop();
        at += 3_000;
    }
    let last = last.unwrap();
    assert!(last.settled && last.lively);
    assert!(
        last.region.width * 10 <= wide * 7,
        "{} against {wide}",
        last.region.width
    );
    assert!(holds(last.region, &centred("明天见", 800.0, 260.0)));
}

#[test]
fn a_name_called_out_or_a_line_over_a_title_is_a_subtitle_too() {
    // Two characters, and a subtitle read together with the title behind it.
    let name = line("光！", 761.0, 800.0, 78.0, 52.0);
    let dated = line("2020年1母馳山", 568.0, 760.0, 464.0, 118.0);
    let over_title = line("2020年1月丹砂山", 568.0, 760.0, 464.0, 118.0);
    for subtitle in [name, dated, over_title] {
        let mut scout = Scout::new(WIDTH, HEIGHT);
        let found = scout.observe(std::slice::from_ref(&subtitle), 0);
        assert_eq!(found.len(), 1, "{}", subtitle.text);
        assert!(found[0].region.height < HEIGHT / 3);
    }
}

#[test]
fn credits_that_roll_by_are_not_set_as_subtitles() {
    let mut scout = Scout::new(WIDTH, HEIGHT);
    let names = ["Anna Holt", "Tom Ashby and friends", "Clara Voss"];
    for (scan, name) in (0u8..).zip(names) {
        let (y, wide) = (
            700.0 - 45.0 * f32::from(scan),
            200.0 + 60.0 * f32::from(scan),
        );
        let found = scout.observe(&[centred(name, y, wide)], u64::from(scan) * 5_000);
        assert!(found.iter().all(|place| !place.subtitle_like));
    }
}
