//! Carrier sentences: a name is rendered once by translating a short sentence
//! that holds it ("我叫X。" / "My name is X."), then the rendering is read
//! back out of the translation.

use super::detector::{NameKind, SourceScript};
use super::lexicon::is_cjk;

/// Which script the session translates into.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetScript {
    Chinese,
    English,
}

/// The sentence the translator sees for one name.
pub fn carrier(source: SourceScript, kind: NameKind, surface: &str) -> String {
    match (source, kind) {
        (SourceScript::Chinese, NameKind::Person) => format!("我叫{surface}。"),
        (SourceScript::Chinese, NameKind::Place) => format!("我来自{surface}。"),
        (SourceScript::Chinese, NameKind::Organization) => format!("我在{surface}工作。"),
        (SourceScript::Chinese, NameKind::Thing) => format!("这就是{surface}。"),
        (SourceScript::English, NameKind::Person) => format!("My name is {surface}."),
        (SourceScript::English, NameKind::Place) => format!("I'm from {surface}."),
        (SourceScript::English, NameKind::Organization) => format!("I work for the {surface}."),
        (SourceScript::English, NameKind::Thing) => format!("This is the {surface}."),
    }
}

const EN_PERSON: &[&str] = &["my name is ", "name's ", "call me ", "i'm ", "i am "];
const EN_PLACE: &[&str] = &["i'm from ", "i am from ", "i come from ", "from "];
const EN_ORG: &[&str] = &[
    "work at the ",
    "work for the ",
    "work in the ",
    "work at ",
    "work for ",
    "work in ",
];
const EN_THING: &[&str] = &[
    "this is the ",
    "this is ",
    "that's the ",
    "that's ",
    "it's ",
];

const ZH_PERSON: &[&str] = &["我叫", "名字是", "名字叫", "我是"];
const ZH_PLACE: &[&str] = &["来自", "來自", "我从", "我從"];
const ZH_ORG: &[&str] = &["为", "為", "在", "给", "給"];
const ZH_ORG_END: &[&str] = &["工作", "做事", "效力", "服务", "服務"];
const ZH_THING: &[&str] = &[
    "这就是",
    "這就是",
    "这便是",
    "這便是",
    "这是",
    "這是",
    "就是",
];

/// Reads the rendered name out of the carrier's translation; `None` when the
/// translation does not hold a usable rendering.
pub fn extract(target: TargetScript, kind: NameKind, output: &str) -> Option<String> {
    let line = output.lines().map(str::trim).find(|l| !l.is_empty())?;
    let raw = match target {
        TargetScript::English => extract_en(kind, line)?,
        TargetScript::Chinese => extract_zh(kind, line)?,
    };
    let value = trim_edges(&raw);
    valid(target, &value).then_some(value)
}

fn extract_en(kind: NameKind, line: &str) -> Option<String> {
    let lower = line.to_ascii_lowercase();
    let cues = match kind {
        NameKind::Person => EN_PERSON,
        NameKind::Place => EN_PLACE,
        NameKind::Organization => EN_ORG,
        NameKind::Thing => EN_THING,
    };
    let (at, cue) = leftmost(&lower, cues)?;
    Some(line[at + cue.len()..].to_string())
}

fn extract_zh(kind: NameKind, line: &str) -> Option<String> {
    let cues = match kind {
        NameKind::Person => ZH_PERSON,
        NameKind::Place => ZH_PLACE,
        NameKind::Organization => ZH_ORG,
        NameKind::Thing => ZH_THING,
    };
    let (at, cue) = leftmost(line, cues)?;
    let rest = &line[at + cue.len()..];
    let rest = match kind {
        NameKind::Organization => {
            let (end, _) = leftmost(rest, ZH_ORG_END)?;
            &rest[..end]
        }
        NameKind::Place if cue.starts_with('我') => rest
            .trim_end_matches(['。', '！', '.', '!'])
            .trim_end_matches(['来', '來']),
        _ => rest,
    };
    Some(rest.to_string())
}

/// The earliest cue in `hay`; at one position the longer cue wins.
fn leftmost<'a>(hay: &str, cues: &[&'a str]) -> Option<(usize, &'a str)> {
    let mut best: Option<(usize, &str)> = None;
    for cue in cues {
        if let Some(at) = hay.find(cue) {
            let better = match best {
                None => true,
                Some((b, c)) => at < b || (at == b && cue.len() > c.len()),
            };
            if better {
                best = Some((at, cue));
            }
        }
    }
    best
}

fn trim_edges(value: &str) -> String {
    const EDGE: &[char] = &[
        '.', '!', '。', '！', ',', '，', '"', '\'', '“', '”', '‘', '’', '「', '」', '《', '》',
    ];
    value.trim().trim_matches(EDGE).trim().to_string()
}

fn valid(target: TargetScript, value: &str) -> bool {
    let count = value.chars().count();
    match target {
        TargetScript::Chinese => {
            (1..=20).contains(&count) && value.chars().any(is_cjk) && !value.contains('\n')
        }
        TargetScript::English => {
            (1..=60).contains(&count)
                && value.chars().any(|c| c.is_ascii_alphabetic())
                && !value.chars().any(is_cjk)
                && value.split_whitespace().count() <= 6
        }
    }
}
