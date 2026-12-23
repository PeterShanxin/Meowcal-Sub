//! Whether the text of a page has changed, for **Translate any text**.
//!
//! A page often holds a clock, a stopwatch or a counter. Every tick is new
//! text to the cue queue, which would translate the whole page again each
//! second. This module hands the queue the reading it already has while only
//! such numbers move, or while the change is past what a prompt carries.
//! Subtitles do not go through it: there every digit counts at once.

use std::time::{Duration, Instant};

/// A number that stood this long before it changed is part of the page, so the
/// change is taken at once: a price, a score, a level.
const STEADY_AFTER: Duration = Duration::from_secs(5);
/// One that changes more often counts only once it stands still this long.
const STOPPED_AFTER: Duration = Duration::from_secs(3);

/// The page the queue is reading, and the last text that differed from it.
#[derive(Default)]
pub struct PageText {
    current: Option<Page>,
    latest: Option<Page>,
}

struct Page {
    /// The reading handed to the queue.
    text: String,
    /// Its words, up to where the prompt was cut.
    words: String,
    cut: bool,
    /// How many numbers the prompt carried after the last of those words.
    trailing: usize,
    numbers: Vec<Number>,
    moved: Option<Moved>,
}

/// Numbers that came, went or took another place among the same words.
struct Moved {
    /// Their places in the last reading.
    places: Vec<usize>,
    since: Instant,
}

struct Number {
    /// How much of the words comes before it.
    place: usize,
    shown: String,
    read: String,
    changed: Instant,
    /// The last change came after the number had stood for a while.
    was_steady: bool,
}

impl PageText {
    /// The text to translate for a reading `text`, of which a prompt carries
    /// `sent`.
    pub fn read(&mut self, text: String, sent: &str, at: Instant) -> String {
        let reading = Reading::of(&text);
        if reading.words.is_empty() {
            return text;
        }
        if let Some(page) = self.current.as_mut().filter(|page| page.holds(&reading)) {
            self.latest = None;
            return page.read(text, reading, at);
        }
        // One misread frame must not take the place of the page around it.
        if let Some(mut page) = self.latest.take_if(|page| page.holds(&reading)) {
            let text = page.read(text, reading, at);
            self.current = Some(page);
            return text;
        }
        self.latest = Some(Page::new(text.clone(), reading, sent, at));
        text
    }

    /// The area showed no text, so what comes next is read afresh.
    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

impl Page {
    fn new(text: String, reading: Reading, sent: &str, at: Instant) -> Self {
        let carried = Reading::of(sent);
        let end = carried.words.len();
        let words = reading.words.get(..end).unwrap_or(&reading.words);
        let trailing = carried.numbers.iter().filter(|(place, _)| *place == end);
        let mut page = Self {
            text,
            words: words.to_string(),
            cut: words.len() < reading.words.len(),
            trailing: trailing.count(),
            numbers: Vec::new(),
            moved: None,
        };
        page.numbers = started(page.numbers_of(reading), at);
        page
    }

    fn holds(&self, reading: &Reading) -> bool {
        reading.words == self.words || (self.cut && reading.words.starts_with(&self.words))
    }

    /// The numbers of `reading` that a prompt carries.
    fn numbers_of(&self, reading: Reading) -> Vec<(usize, String)> {
        let mut numbers = reading.numbers;
        if self.cut {
            let end = self.words.len();
            let before = numbers.partition_point(|(place, _)| *place < end);
            let at_end = numbers.partition_point(|(place, _)| *place <= end) - before;
            numbers.truncate(before + at_end.min(self.trailing));
        }
        numbers
    }

    fn read(&mut self, text: String, reading: Reading, at: Instant) -> String {
        let numbers = self.numbers_of(reading);
        let stopped = |since: Instant| at.saturating_duration_since(since) >= STOPPED_AFTER;
        let places = || numbers.iter().map(|(place, _)| *place);
        if !places().eq(self.numbers.iter().map(|number| number.place)) {
            // Only the places count: a clock among them never stands still.
            let last = self.moved.take();
            let since = last.as_ref().map_or(at, |moved| moved.since);
            if stopped(since) && last.is_some_and(|moved| places().eq(moved.places)) {
                self.text = text;
                self.numbers = started(numbers, at);
            } else {
                let places = places().collect();
                self.moved = Some(Moved { places, since });
            }
            return self.text.clone();
        }
        self.moved = None;
        let mut settled = false;
        for (number, (_, read)) in self.numbers.iter_mut().zip(numbers) {
            if read != number.read {
                let stood = at.saturating_duration_since(number.changed);
                number.was_steady = stood >= STEADY_AFTER;
                number.changed = at;
                number.read = read;
            } else if read != number.shown {
                settled |= number.was_steady || stopped(number.changed);
            }
        }
        if settled {
            self.text = text;
            for number in &mut self.numbers {
                number.shown.clone_from(&number.read);
            }
        }
        self.text.clone()
    }
}

fn started(numbers: Vec<(usize, String)>, at: Instant) -> Vec<Number> {
    let start = |(place, shown): (usize, String)| Number {
        place,
        read: shown.clone(),
        shown,
        changed: at,
        was_steady: false,
    };
    numbers.into_iter().map(start).collect()
}

/// The letters and symbols of a text, and its numbers with their places among
/// them. Case, spacing and sentence punctuation, which recognition changes from
/// one reading to the next, belong to neither.
#[derive(Default)]
struct Reading {
    words: String,
    numbers: Vec<(usize, String)>,
}

impl Reading {
    fn of(text: &str) -> Self {
        let mut out = Self::default();
        let chars: Vec<char> = text.chars().collect();
        let (mut in_number, mut token_end, mut token_is_number) = (false, 0, false);
        for (i, &c) in chars.iter().enumerate() {
            if i >= token_end {
                let rest = &chars[i..];
                let end = rest.iter().position(|c| !in_token(*c));
                let token = &rest[..end.unwrap_or(rest.len())];
                token_end = i + token.len().max(1);
                // `1O:3l` is a clock whose zero and one were read as letters.
                token_is_number = token.iter().any(char::is_ascii_digit)
                    && token.iter().all(|c| as_digit(*c).is_some());
            }
            let digit = match c {
                _ if token_is_number => as_digit(c),
                _ => Some(c).filter(|c| c.is_numeric()),
            };
            let joins = matches!(c, ':' | '：' | '.' | ',' | '/' | '-' | '−')
                && chars.get(i + 1).is_some_and(|next| next.is_numeric());
            if let Some(part) = digit.or(joins.then_some(c)) {
                if !in_number {
                    out.numbers.push((out.words.len(), String::new()));
                }
                if let Some((_, number)) = out.numbers.last_mut() {
                    number.push(part);
                }
                in_number = true;
            } else {
                in_number = false;
                if !c.is_whitespace() && !is_punctuation(c) {
                    out.words.extend(c.to_lowercase());
                }
            }
        }
        out
    }
}

fn in_token(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '|'
}

fn as_digit(c: char) -> Option<char> {
    match c {
        'o' | 'O' => Some('0'),
        'l' | 'I' | '|' => Some('1'),
        _ => c.is_ascii_digit().then_some(c),
    }
}

fn is_punctuation(c: char) -> bool {
    matches!(
        c,
        '.' | ',' | '!' | '?' | ';' | ':' | '…' | '。' | '，' | '！' | '？' | '；' | '：' | '、'
    )
}

#[cfg(test)]
#[path = "page_text_tests.rs"]
mod tests;
