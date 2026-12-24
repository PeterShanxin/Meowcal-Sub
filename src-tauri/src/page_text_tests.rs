use super::*;
use crate::pipeline_session::PipelineToken;
use crate::subtitle_queue::{Frame, SubtitleQueue};

const PROMPT: usize = 300;

/// Read a page every `every` ms for `reads` readings and list what the queue
/// was asked to translate. Mirrors how a capture lane feeds the queue.
fn replay(every: u64, reads: u64, page: impl Fn(u64) -> String) -> Vec<String> {
    let start = Instant::now();
    let mut pages = PageText::default();
    let mut queue = SubtitleQueue::<String>::new(Duration::from_millis(every));
    let mut translated = Vec::new();
    for i in 0..reads {
        let ms = i * every;
        let at = start + Duration::from_millis(ms);
        let read = page(ms);
        let text = if read.is_empty() {
            pages.clear();
            read
        } else {
            let sent: String = read.chars().take(PROMPT).collect();
            pages.read(read, &sent, at)
        };
        let frame = Frame {
            token: PipelineToken {
                session_id: 1,
                capture_id: i,
            },
            region_generation: 0,
            text: text.clone(),
            context_prompt: None,
            started: at,
            capture_ms: 5,
            ocr_ms: 40,
            sample_ms: every,
        };
        if queue.observe(frame, true, at).is_some() {
            translated.push(text);
        }
    }
    translated
}

fn clock(ms: u64) -> String {
    let s = 59 * 60 + 40 + ms / 1000;
    format!("{:02}:{:02}:{:02}", 9 + s / 3600, s / 60 % 60, s % 60)
}

#[test]
fn a_running_clock_does_not_translate_the_page_again() {
    for every in [125, 250, 400] {
        let page = |ms| format!("File Edit View {} Ready to install", clock(ms));
        assert_eq!(replay(every, 60_000 / every, page).len(), 1, "{every} ms");
        let page = |ms| format!("正在下载更新，请不要关闭电脑。{}", clock(ms));
        assert_eq!(replay(every, 60_000 / every, page).len(), 1, "{every} ms");
        let page = |ms: u64| format!("Lap {}.{} s Tap to stop", ms / 1000, ms / 200 % 5);
        assert_eq!(replay(every, 60_000 / every, page).len(), 1, "{every} ms");
    }
}

#[test]
fn a_clock_whose_digits_are_misread_or_vanish_is_still_a_clock() {
    let page = |ms| {
        let clock = match ms / 1000 % 4 {
            0 => clock(ms).replacen('0', "O", 1),
            1 => clock(ms).replace(':', " : "),
            2 => String::new(),
            _ => clock(ms),
        };
        format!("Open the settings {clock} to continue")
    };
    assert_eq!(replay(250, 240, page).len(), 1);
}

#[test]
fn a_page_with_a_clock_is_translated_even_when_reading_is_slower_than_the_clock() {
    let page = |ms| format!("Choose a language {} Continue", clock(ms));
    assert_eq!(replay(1_300, 20, page).len(), 1);
}

#[test]
fn new_words_are_translated_at_once_beside_a_running_clock() {
    let page = |ms| {
        let words = if ms < 4_000 {
            "Checking your files"
        } else {
            "Your files are safe"
        };
        format!("{words} {}", clock(ms))
    };
    let translated = replay(250, 40, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].starts_with("Your files are safe"));
    assert_eq!(replay(250, 18, page).len(), 2, "within two readings");
}

#[test]
fn a_number_that_changes_once_is_translated_again() {
    // It had stood for a while, so the change is not a clock.
    let page = |ms| {
        format!(
            "Your order total is {} dollars",
            if ms < 8_000 { 500 } else { 620 }
        )
    };
    assert_eq!(replay(250, 60, page).len(), 2);
    assert_eq!(replay(250, 36, page).len(), 2, "within a second");
    // It changed soon after the page appeared, then stood still.
    let page = |ms| format!("Level {} Press any key", if ms < 1_000 { 3 } else { 4 });
    let translated = replay(250, 24, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains('4'));
}

#[test]
fn a_clock_that_stops_is_translated_with_its_last_time() {
    let page = |ms: u64| format!("Finished in {} seconds", 10 + ms.min(6_000) / 1000);
    let translated = replay(250, 80, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("16"));
}

#[test]
fn one_misread_frame_leaves_the_page_as_it_was() {
    let page = |ms| match ms {
        3_000 | 7_000 => format!("0pen the settlngs {} to continue", clock(ms)),
        5_000 => format!("Open the sett1ngs {} continue", clock(ms)),
        9_000 => "Your total is 900".into(),
        _ => format!("Open the settings {} to continue", clock(ms)),
    };
    assert_eq!(replay(250, 80, page).len(), 1);
    let page = |ms| format!("Your total is {}", if ms == 8_000 { 900 } else { 500 });
    assert_eq!(replay(250, 80, page).len(), 1);
}

#[test]
fn a_page_that_comes_back_shows_the_time_it_came_back() {
    let page = |ms| match ms {
        5_000..15_000 => String::new(),
        _ => format!("Train to the coast {}", clock(ms)),
    };
    let translated = replay(250, 80, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].ends_with(&clock(15_000)));
}

#[test]
fn inserted_removed_and_edited_words_change_a_long_page() {
    let body = "The museum opens every day except Monday and closes at dusk. ".repeat(12);
    for edited in [
        format!("Visitor notice. {body}"),
        body.replacen(
            "The museum opens every day except Monday and closes at dusk. ",
            "",
            11,
        ),
        body.replacen("every day", "every night", 1),
        format!("The gallery {}", &body["The museum ".len()..]),
    ] {
        let page = |ms| {
            if ms < 3_000 {
                body.clone()
            } else {
                edited.clone()
            }
        };
        assert_eq!(replay(250, 40, page).len(), 2);
    }
}

#[test]
fn text_past_what_a_prompt_carries_is_not_a_change() {
    let body = "The museum opens every day except Monday and closes at dusk. ".repeat(6);
    let log =
        |ms: u64| body.clone() + &"One more visitor has arrived. ".repeat(ms as usize / 1_000);
    assert_eq!(replay(250, 80, log).len(), 1);
}

#[test]
fn spacing_that_comes_and_goes_is_not_a_change() {
    let page = |ms: u64| match ms / 1_000 % 2 {
        0 => format!("Your storage is almost full {}", clock(ms)),
        _ => format!("Your sto rage is almostfull {}", clock(ms)),
    };
    assert_eq!(replay(250, 80, page).len(), 1);
}

#[test]
fn a_score_or_a_price_beside_a_running_clock_is_kept_up_to_date() {
    let score = |ms| {
        format!(
            "Reds 1 - {} Blues {}",
            if ms < 30_000 { 1 } else { 2 },
            clock(ms)
        )
    };
    let total = |ms| {
        let total = if ms < 30_000 { 500 } else { 620 };
        format!("Order total {total} pay before {}", clock(ms))
    };
    for (page, new) in [(&score as &dyn Fn(u64) -> String, "- 2"), (&total, "620")] {
        assert_eq!(replay(250, 124, page).len(), 2, "within a second");
        let translated = replay(250, 240, page);
        assert_eq!(translated.len(), 2);
        assert!(translated[1].contains(new));
    }
}

#[test]
fn a_moving_number_does_not_shift_the_end_of_a_long_page() {
    let body = "The museum opens every day except Monday and closes at dusk. ".repeat(12);
    let load = |ms: u64| format!("CPU {}% {body}", [9, 12, 8, 105][ms as usize / 1_000 % 4]);
    let spaced = |ms: u64| match ms / 1_000 % 2 {
        0 => format!("{} {body}", clock(ms)),
        _ => format!(
            "{} {}",
            clock(ms).replace(':', " : "),
            body.replace("museum opens", "museumopens")
        ),
    };
    assert_eq!(replay(250, 240, load).len(), 1);
    assert_eq!(replay(250, 240, spaced).len(), 1);
}

#[test]
fn a_number_joined_to_its_word_is_the_same_reading() {
    for (apart, joined) in [
        ("Level 3 of 10", "Level3 of 10"),
        ("5 of 10", "5of 10"),
        ("Total 500", "Total500"),
    ] {
        let page = |ms: u64| {
            if ms % 2_000 < 1_000 {
                apart.into()
            } else {
                joined.into()
            }
        };
        assert_eq!(replay(250, 80, page).len(), 1, "{joined}");
    }
}

#[test]
fn a_page_glimpsed_before_is_read_afresh() {
    let page = |ms| match ms {
        10_000 => "Score 1 to 0".into(),
        0..20_000 => format!("Loading the match {}", clock(ms)),
        _ => "Score 7 to 2".into(),
    };
    let translated = replay(250, 120, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains('7'));
}

#[test]
fn numbers_that_come_and_go_count_once_they_stay() {
    let page = |ms| format!("Unread messages {}", if ms < 4_000 { "" } else { "12" });
    let translated = replay(250, 40, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("12"));
}

#[test]
fn a_number_that_takes_another_place_is_translated_again() {
    let page = |ms| {
        let words = if ms < 8_000 {
            "I have 2 cats and dogs"
        } else {
            "I have cats and 2 dogs"
        };
        format!("{words} {}", clock(ms))
    };
    let translated = replay(250, 80, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("2 dogs"));
}

#[test]
fn a_number_that_ends_the_prompt_is_kept_up_to_date() {
    let page = |ms| {
        let total = if ms < 8_000 { 500 } else { 620 };
        format!("{} Total {total} dollars due", "a".repeat(290))
    };
    let translated = replay(250, 60, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("620"));
    let page = |ms| format!("{} Time {} left", "a".repeat(285), clock(ms));
    assert_eq!(replay(250, 240, page).len(), 1);
}

#[test]
fn a_number_that_comes_or_goes_beside_a_running_clock_counts_once_it_stays() {
    // Now and then the clock itself is read as three numbers.
    let time = |ms| match ms % 2_000 {
        750 => clock(ms).replace(':', " : "),
        _ => clock(ms),
    };
    let comes = |ms| {
        format!(
            "Unread messages {} {}",
            if ms < 8_000 { "" } else { "12" },
            time(ms)
        )
    };
    let goes = |ms| {
        format!(
            "Unread messages {} {}",
            if ms < 8_000 { "12" } else { "" },
            time(ms)
        )
    };
    for page in [&comes as &dyn Fn(u64) -> String, &goes] {
        assert_eq!(replay(250, 50, page).len(), 2, "within five seconds");
        let translated = replay(250, 240, page);
        assert_eq!(translated.len(), 2);
        assert_eq!(
            translated[1].contains("12 "),
            !translated[0].contains("12 ")
        );
    }
}

#[test]
fn words_and_numbers_that_enter_the_end_of_the_prompt_are_a_change() {
    for (before, after) in [("!!!", "USD"), ("!!!", "12 "), ("???", "off")] {
        let page = |ms| {
            let end = if ms < 8_000 { before } else { after };
            format!("{} Total 500 {end} dollars due", "a".repeat(285))
        };
        let translated = replay(250, 80, page);
        assert_eq!(translated.len(), 2, "{after}");
        assert!(translated[1].contains(after));
    }
}

#[test]
fn a_number_misread_while_another_changes_is_not_translated() {
    let page = |ms| {
        let total = if ms == 8_250 { 900 } else { 500 };
        let score = if ms < 8_000 { 1 } else { 2 };
        format!("Total {total} dollars Score {score} points {}", clock(ms))
    };
    let translated = replay(250, 80, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("Total 500 dollars Score 2"));
    let page = |ms| {
        let total = if ms == 11_000 { 900 } else { 500 };
        let unread = if ms < 8_000 { "" } else { "12" };
        format!("Total {total} dollars Unread {unread} {}", clock(ms))
    };
    let translated = replay(250, 80, page);
    assert_eq!(translated.len(), 2);
    assert!(translated[1].contains("Total 500 dollars Unread 12"));
}

#[test]
fn a_page_where_some_number_always_changes_is_kept_up_to_date() {
    // Every reading, one of twenty counters moves on after five seconds.
    let page = |ms: u64| {
        let count = |i: u64| 10 + (ms / 250 + i) / 20;
        (0..20).fold(String::new(), |page, i| {
            format!(
                "{page}{} {} ",
                ["Disk", "Fan", "Core", "Port"][i as usize % 4],
                count(i)
            )
        })
    };
    let translated = replay(250, 120, page);
    assert!(translated.len() > 5);
}
