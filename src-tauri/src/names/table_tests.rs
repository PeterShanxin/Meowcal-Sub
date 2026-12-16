use super::carrier::{carrier, extract, TargetScript};
use super::detector::{NameKind, SourceScript};
use super::table::NameTable;

#[test]
fn only_chinese_english_pairs_get_a_table() {
    assert!(NameTable::for_pair("zh-Hans", "en").is_some());
    assert!(NameTable::for_pair("en-US", "zh-Hant").is_some());
    assert!(NameTable::for_pair("zh-Hant", "zh-Hans").is_none());
    assert!(NameTable::for_pair("ja", "en").is_none());
    assert!(NameTable::for_pair("en", "fr").is_none());
}

#[test]
fn carriers_follow_kind_and_script() {
    assert_eq!(
        carrier(SourceScript::Chinese, NameKind::Person, "林晓雨"),
        "我叫林晓雨。"
    );
    assert_eq!(
        carrier(SourceScript::Chinese, NameKind::Place, "横滨"),
        "我来自横滨。"
    );
    assert_eq!(
        carrier(SourceScript::English, NameKind::Organization, "Brightline"),
        "I work for the Brightline."
    );
}

#[test]
fn english_renderings_are_read_back() {
    let r = |kind, out| extract(TargetScript::English, kind, out);
    assert_eq!(
        r(NameKind::Person, "My name is Lin Xiaoyu."),
        Some("Lin Xiaoyu".into())
    );
    assert_eq!(r(NameKind::Person, "I'm Frieren!"), Some("Frieren".into()));
    assert_eq!(
        r(NameKind::Place, "I'm from Yokohama."),
        Some("Yokohama".into())
    );
    assert_eq!(
        r(NameKind::Organization, "I work at Tingen Bank."),
        Some("Tingen Bank".into())
    );
    assert_eq!(
        r(NameKind::Thing, "This is the Excalibur."),
        Some("Excalibur".into())
    );
    assert_eq!(r(NameKind::Person, "Hello there."), None);
    assert_eq!(r(NameKind::Person, "My name is 林晓雨."), None);
}

#[test]
fn chinese_renderings_are_read_back() {
    let r = |kind, out| extract(TargetScript::Chinese, kind, out);
    assert_eq!(r(NameKind::Person, "我叫霍洛威。"), Some("霍洛威".into()));
    assert_eq!(
        r(NameKind::Person, "我的名字是霍洛威！"),
        Some("霍洛威".into())
    );
    assert_eq!(r(NameKind::Place, "我来自芝加哥。"), Some("芝加哥".into()));
    assert_eq!(r(NameKind::Place, "我從芝加哥來。"), Some("芝加哥".into()));
    assert_eq!(
        r(NameKind::Organization, "我为光明线公司工作。"),
        Some("光明线公司".into())
    );
    assert_eq!(r(NameKind::Thing, "这就是「黑剑」。"), Some("黑剑".into()));
    assert_eq!(r(NameKind::Person, "你好。"), None);
}

#[test]
fn accepted_names_are_rendered_once_and_hinted() {
    let mut table = NameTable::new(SourceScript::Chinese, TargetScript::English);
    table.observe("林晓雨，你回来了");
    table.observe("林晓雨说她不去了");
    let job = table.next_render().expect("one name to render");
    assert_eq!(job.surface, "林晓雨");
    assert_eq!(job.text, "我叫林晓雨。");
    assert!(table.next_render().is_none());
    assert_eq!(table.hints_for("林晓雨去哪了"), None);
    table.finish_render(&job.surface, Some("My name is Lin Xiaoyu."));
    assert_eq!(
        table.hints_for("林晓雨去哪了").as_deref(),
        Some("林晓雨 翻译成 Lin Xiaoyu")
    );
    assert_eq!(table.hints_for("我们走吧"), None);
}

#[test]
fn failed_rendering_gives_no_hint_and_no_retry() {
    let mut table = NameTable::new(SourceScript::Chinese, TargetScript::English);
    table.observe("林晓雨，你回来了");
    table.observe("林晓雨说她不去了");
    let job = table.next_render().unwrap();
    table.finish_render(&job.surface, None);
    assert!(table.next_render().is_none());
    assert_eq!(table.hints_for("林晓雨来了"), None);
}

#[test]
fn latin_names_match_whole_words_only() {
    let mut table = NameTable::new(SourceScript::English, TargetScript::Chinese);
    assert!(table.add_external("Will", NameKind::Person, "Will, wait!"));
    let job = table.next_render().unwrap();
    table.finish_render(&job.surface, Some("我叫威尔。"));
    assert!(table.hints_for("Will, come here").is_some());
    assert!(table.hints_for("Willow trees grow here").is_none());
}

#[test]
fn external_names_must_appear_in_the_captured_line() {
    let mut table = NameTable::new(SourceScript::Chinese, TargetScript::English);
    assert!(!table.add_external("克莱恩", NameKind::Person, "你醒了吗"));
    assert!(table.add_external("克莱恩", NameKind::Person, "克莱恩，你醒了吗"));
    assert!(!table.add_external("克莱恩", NameKind::Person, "克莱恩，你醒了吗"));
    assert!(!table.add_external("Klein", NameKind::Person, "Klein"));
}

#[test]
fn longer_names_hide_the_shorter_names_inside_them() {
    let mut table = NameTable::new(SourceScript::Chinese, TargetScript::English);
    table.add_external("克莱恩", NameKind::Person, "克莱恩·莫雷蒂");
    table.add_external("克莱恩·莫雷蒂", NameKind::Person, "克莱恩·莫雷蒂");
    while let Some(job) = table.next_render() {
        let out = if job.surface.contains('·') {
            "My name is Klein Moretti."
        } else {
            "My name is Klein."
        };
        table.finish_render(&job.surface, Some(out));
    }
    assert_eq!(
        table.hints_for("克莱恩·莫雷蒂来了").as_deref(),
        Some("克莱恩·莫雷蒂 翻译成 Klein Moretti")
    );
}

#[test]
fn a_line_held_on_screen_counts_once() {
    let mut table = NameTable::for_pair("zh-Hans", "en").expect("pair");
    assert!(table.observe("林晓雨说她不去了"));
    assert!(!table.observe("林晓雨说她不去了"));
    assert!(!table.observe("  林晓雨说她不去了 "));
    assert!(table.next_render().is_none());
    assert!(table.observe("林晓雨，你回来了"));
    assert!(table.next_render().is_some());
}
