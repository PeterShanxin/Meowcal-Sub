//! Detector behaviour on short scripted scenes. The full parity check against
//! the reference rules lives outside the repository; these pin the cases the
//! rules were tuned for.

use super::detector::{Detector, SourceScript};

fn run(script: SourceScript, lines: &[&str]) -> Vec<(String, char)> {
    let mut detector = Detector::new(script);
    for (i, line) in lines.iter().enumerate() {
        detector.feed(i, line);
    }
    let mut names = detector.snapshot();
    names.sort();
    names
}

fn zh(lines: &[&str]) -> Vec<(String, char)> {
    run(SourceScript::Chinese, lines)
}

fn has(names: &[(String, char)], surface: &str, kind: char) -> bool {
    names.iter().any(|(s, k)| s == surface && *k == kind)
}

#[test]
fn vocative_and_cue_accept_a_person_after_two_lines() {
    let names = zh(&["林晓雨，你回来了", "林晓雨说她不去了"]);
    assert!(has(&names, "林晓雨", 'p'), "{names:?}");
}

#[test]
fn one_mention_is_not_enough() {
    let names = zh(&["林晓雨说她不去了"]);
    assert!(names.is_empty(), "{names:?}");
}

#[test]
fn city_people_line_is_not_a_person() {
    let names = zh(&[
        "成都的人说这个很好吃",
        "我们明天去吃火锅",
        "成都的人说这个很好吃",
    ]);
    assert!(!names.iter().any(|(_, k)| *k == 'p'), "{names:?}");
}

#[test]
fn transliterated_names_are_found() {
    let names = zh(&["芙莉莲，走吧", "芙莉莲大人在哪里"]);
    assert!(has(&names, "芙莉莲", 'p'), "{names:?}");
}

#[test]
fn place_suffix_gives_the_place() {
    let names = zh(&["我在横滨市住了三年"]);
    assert!(has(&names, "横滨市", 'l'), "{names:?}");
}

#[test]
fn ordinary_place_words_stay_quiet() {
    let names = zh(&[
        "我在上面等你",
        "明天要去医院看病",
        "他在县城上班",
        "我们去市中心吃饭吧",
        "这里的湖水很清",
        "整个城市都停电了",
    ]);
    assert!(names.is_empty(), "{names:?}");
}

#[test]
fn traditional_lines_keep_their_own_characters() {
    let names = zh(&["克萊恩，你醒了", "克萊恩先生在嗎"]);
    assert!(has(&names, "克萊恩", 'p'), "{names:?}");
}

#[test]
fn english_names_need_two_lines_or_a_strong_cue() {
    let names = run(
        SourceScript::English,
        &["Holloway, are you there?", "I told Holloway everything."],
    );
    assert!(has(&names, "Holloway", 'p'), "{names:?}");
}

#[test]
fn english_common_words_at_line_start_are_ignored() {
    let names = run(
        SourceScript::English,
        &[
            "Listen to me.",
            "Listen, we have to go.",
            "Night is coming.",
        ],
    );
    assert!(!has(&names, "Listen", 'p'), "{names:?}");
}

#[test]
fn pruning_keeps_accepted_names() {
    let mut detector = Detector::new(SourceScript::Chinese);
    detector.feed(0, "林晓雨，你回来了");
    detector.feed(1, "林晓雨说她不去了");
    detector.prune_weak();
    assert!(detector.accepted().iter().any(|n| n.surface == "林晓雨"));
}
