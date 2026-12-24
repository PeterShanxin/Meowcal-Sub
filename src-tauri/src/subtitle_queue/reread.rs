//! Whether a reading that differs from the line on screen is that line again.
//!
//! Translating a line twice costs a moment; holding an old line over a new one
//! loses dialogue. So a legible word, digit or sign that differs makes a new
//! line at once. Only garbled readings have to last a little longer.

use super::observation::identity;
use crate::ocr_corruption::{is_garbled, is_impossible_inside_a_word, is_mostly_noise};
use std::time::Duration;

/// How long garbled readings must go on before one replaces the clean line it
/// resembles. A few misread frames pass sooner.
pub(super) const SETTLES_AFTER: Duration = Duration::from_secs(1);

const MIN_SIMILARITY: f32 = 0.75;
/// `Fr•day` is not a reading of `Monday`, nor `can•t` one of `can`.
const MIN_WORD_SIMILARITY: f32 = 0.65;
/// Longer text is a page, where comparing every character costs too much.
const MAX_COMPARED_CHARS: usize = 240;
/// `No, more` is not `No more`: a mark after so few characters is kept.
const SHORT_CLAUSE: usize = 5;
const SHORT_ACRONYM: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Reread {
    /// The same line; at most its spacing or punctuation differs.
    Same,
    /// Probably the same line, read worse.
    Garbled,
    /// Another line, or a garbled one read better.
    New,
}

pub(super) fn compare(shown: &str, reading: &str) -> Reread {
    let (old, new) = (letters(shown), letters(reading));
    if old == new {
        Reread::Same
    } else if old.chars().count().max(new.chars().count()) <= MAX_COMPARED_CHARS
        && noisy_words(reading) > noisy_words(shown)
        // The gate never lets a mostly garbled reading become a cue, so this
        // only decides whether it may end the line on screen.
        && (is_mostly_noise(reading) || only_garbles(shown, reading))
        && similarity(&old, &new) >= MIN_SIMILARITY
    {
        Reread::Garbled
    } else {
        Reread::New
    }
}

fn noisy_words(text: &str) -> usize {
    text.split_whitespace()
        .filter(|word| is_noise(word))
        .count()
}

/// Whether `reading` is `shown` with some words garbled: its legible words are
/// the ones around them, in order, and each garbled run resembles the words it
/// stands for. Noise from beside the line may come before it.
fn only_garbles(shown: &str, reading: &str) -> bool {
    let shown: Vec<String> = shown.split_whitespace().map(letters).collect();
    let mut at = 0;
    let mut garbled = String::new();
    let stands_for = |garbled: &str, from: usize, to: usize| match (garbled, from == to) {
        ("", nothing_missing) => nothing_missing,
        (_, true) => to == 0,
        _ => similarity(garbled, &shown[from..to].concat()) >= MIN_WORD_SIMILARITY,
    };
    for word in reading.split_whitespace() {
        if is_noise(word) {
            garbled.push_str(&letters(word));
            continue;
        }
        if !word.contains(char::is_alphanumeric) {
            continue;
        }
        let word = letters(word);
        let Some(next) = shown[at..].iter().position(|known| *known == word) else {
            return false;
        };
        if !stands_for(&garbled, at, at + next) {
            return false;
        }
        garbled.clear();
        at += next + 1;
    }
    stands_for(&garbled, at, shown.len())
}

/// A garbled word that nobody writes on purpose, unlike `R&D`, `he/she` or
/// `f**k`.
fn is_noise(word: &str) -> bool {
    let mut symbols = word
        .chars()
        .filter(|&c| c != '*' && is_impossible_inside_a_word(c));
    let on_purpose = match (symbols.next(), symbols.next()) {
        (None, _) | (Some('&' | '/'), None) => true,
        _ => word.chars().count() <= SHORT_ACRONYM && !word.contains(char::is_lowercase),
    };
    is_garbled(word) && !on_purpose
}

/// The text without spacing and most sentence punctuation. Kept are a mark
/// that ends a short clause, a point, comma or colon right before a digit, and
/// a gap between two digits: `.5`, `1.25` and `1 2` are not `5`, `125` and `12`.
fn letters(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut clause = 0;
    let mut gap: Option<char> = None;
    let mut mark = false;
    for c in identity(text).chars() {
        if c.is_whitespace() || is_sentence_mark(c) {
            gap = Some(c);
            mark |= is_sentence_mark(c);
            continue;
        }
        if let Some(last) = gap.take() {
            let joins = match last {
                '.' => Some('.'),
                ',' | '，' => Some(','),
                ':' | '：' => Some(':'),
                _ if out.ends_with(char::is_numeric) => Some(' '),
                _ => None,
            };
            match joins.filter(|_| c.is_numeric()) {
                Some(joined) => out.push(joined),
                None if mark && (1..=SHORT_CLAUSE).contains(&clause) => out.push(','),
                None => {}
            }
            if std::mem::take(&mut mark) {
                clause = 0;
            }
        }
        out.push(c);
        clause += 1;
    }
    out
}

fn is_sentence_mark(c: char) -> bool {
    matches!(
        c,
        '.' | ','
            | '!'
            | '?'
            | ';'
            | ':'
            | '…'
            | '。'
            | '，'
            | '！'
            | '？'
            | '；'
            | '：'
            | '、'
            | '"'
            | '“'
            | '”'
            | '「'
            | '」'
            | '『'
            | '』'
    )
}

/// The share of the longer text that needs no edit to become the other.
fn similarity(a: &str, b: &str) -> f32 {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = std::mem::replace(&mut row[0], i + 1);
        for (j, y) in b.iter().enumerate() {
            let replaced = diagonal + usize::from(x != y);
            diagonal = row[j + 1];
            row[j + 1] = replaced.min(diagonal + 1).min(row[j] + 1);
        }
    }
    1.0 - row[b.len()] as f32 / a.len().max(b.len()).max(1) as f32
}
