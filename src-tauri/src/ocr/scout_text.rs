//! How the scout tells subtitle text from the other text on a screen, and
//! one read of a line from the next.

/// A new subtitle shares little with the one before it. Two reads of one
/// line that differ by more than reading noise, but by less than this, are a
/// line being typed out or a label that flickers: not a replaced subtitle.
const REPLACED_BELOW: f32 = 0.45;

/// Clocks, counters and progress readouts change all the time and are not
/// subtitles. A subtitle is mostly letters.
pub(super) fn reads_as_words(text: &str) -> bool {
    let letters = text.chars().filter(|ch| ch.is_alphabetic()).count();
    let digits = text.chars().filter(|ch| ch.is_numeric()).count();
    // One character can be a whole word where words are not spelled out.
    let word = text
        .chars()
        .any(|ch| ch.is_alphabetic() && ch >= '\u{2E80}');
    // A date in a caption is half digits; a clock is all digits.
    (letters >= 2 || word) && letters * 2 >= digits
}

/// Whether most of the letters belong to `script`. A script the table does not
/// know decides nothing.
pub(crate) fn written_in(script: &str, text: &str) -> bool {
    use crate::llm::output_script::matches;
    if !matches(script, sample_of(script)) {
        return true;
    }
    let letters = text.chars().filter(|ch| ch.is_alphabetic());
    let (mut all, mut ours) = (0usize, 0usize);
    for ch in letters {
        all += 1;
        ours += usize::from(matches(script, ch));
    }
    ours * 5 >= all * 3
}

/// One letter of each script the table knows, to tell a known script from an
/// unknown one.
fn sample_of(script: &str) -> char {
    match script {
        "Hans" | "Hant" | "Jpan" => '\u{4e00}',
        "Kore" => '\u{ac00}',
        "Latn" => 'a',
        "Cyrl" => '\u{0430}',
        "Arab" => '\u{0627}',
        "Hebr" => '\u{05d0}',
        "Thai" => '\u{0e01}',
        "Deva" => '\u{0905}',
        "Beng" => '\u{0985}',
        "Gujr" => '\u{0a85}',
        "Taml" => '\u{0b85}',
        "Telu" => '\u{0c05}',
        "Khmr" => '\u{1780}',
        "Mymr" => '\u{1000}',
        "Tibt" => '\u{0f40}',
        _ => ' ',
    }
}

/// Letters and digits only, so punctuation and spacing noise between two reads
/// of one line do not look like new text.
pub fn identity(text: &str) -> String {
    text.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Whether two reads are the same line. A small frame misreads a character now
/// and then, so most of the character pairs must agree, not all of them.
pub fn same_text(a: &str, b: &str) -> bool {
    likeness(a, b) >= 0.7
}

/// Whether new text took the place of old text. A subtitle is replaced whole:
/// no line of the new one resembles a line of the old one. A block that only
/// lost or gained a line, or whose numbers moved, is the same text.
pub(super) fn replaced(before: &[String], now: &[String]) -> bool {
    let words = |line: &String| -> String { line.chars().filter(|ch| !ch.is_numeric()).collect() };
    let before: Vec<String> = before.iter().map(words).collect();
    !before.is_empty()
        && now.iter().map(words).all(|line| {
            before
                .iter()
                .all(|old| likeness(old, &line) < REPLACED_BELOW)
        })
}

/// Whether most of `text` is not in `known`, the lines read at a place before,
/// one to a line. A menu read at a small size flickers between the same few
/// readings and is never new; the next subtitle is.
pub fn fresh(known: &str, text: &str) -> bool {
    let known: Vec<String> = known.lines().flat_map(parts).collect();
    let parts = parts(text);
    let old = parts.iter().filter(|part| known.contains(part)).count();
    !parts.is_empty() && old * 2 < parts.len()
}

/// The pieces a text is compared by: words where words are spaced, and pairs
/// of characters where they are not.
fn parts(text: &str) -> Vec<String> {
    if text.chars().any(|ch| ch as u32 >= 0x2e80) {
        let letters: Vec<char> = identity(text)
            .chars()
            .filter(|ch| !ch.is_numeric())
            .collect();
        if letters.len() == 1 {
            return vec![letters[0].to_string()];
        }
        return letters
            .windows(2)
            .map(|pair| pair.iter().collect())
            .collect();
    }
    // Short words are in every sentence and tell two of them apart poorly.
    let words = |least: usize| -> Vec<String> {
        text.split_whitespace()
            .map(identity)
            .filter(|word| word.chars().filter(|ch| ch.is_alphabetic()).count() >= least)
            .collect()
    };
    Some(words(4))
        .filter(|long| !long.is_empty())
        .unwrap_or_else(|| words(1))
}

/// The last few lines read at one place.
#[derive(Clone, Debug, Default)]
pub struct Recent(std::collections::VecDeque<String>);

impl Recent {
    const LINES: usize = 12;

    /// Remember `text`. Returns whether it was new here; see `fresh`.
    pub fn take(&mut self, text: &str) -> bool {
        let new = fresh(&self.text(), text);
        if self.0.back().is_none_or(|last| last != text) {
            if self.0.len() >= Self::LINES {
                self.0.pop_front();
            }
            self.0.push_back(text.replace('\n', " "));
        }
        new
    }

    /// The remembered lines, one to a line.
    pub fn text(&self) -> String {
        self.0
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

/// How much of two reads is the same text, from 0 to 1.
fn likeness(a: &str, b: &str) -> f32 {
    let a: Vec<char> = identity(a).chars().collect();
    let b: Vec<char> = identity(b).chars().collect();
    if a == b {
        return 1.0;
    }
    if a.len() < 2 || b.len() < 2 {
        return 0.0;
    }
    let pairs = |text: &[char]| -> Vec<(char, char)> {
        text.windows(2).map(|pair| (pair[0], pair[1])).collect()
    };
    let (left, mut right) = (pairs(&a), pairs(&b));
    let longer = left.len().max(right.len());
    let mut shared = 0usize;
    for pair in &left {
        if let Some(index) = right.iter().position(|other| other == pair) {
            right.swap_remove(index);
            shared += 1;
        }
    }
    shared as f32 / longer as f32
}
