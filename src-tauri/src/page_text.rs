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
    words: String,
    /// How much of the words a prompt carried.
    carried: usize,
    numbers: Vec<Number>,
    moved: Option<Moved>,
    /// A change was ready at the last reading and waited for this one.
    waited: bool,
}

/// Numbers that came, went or took another place among the same words.
struct Moved {
    numbers: Vec<Number>,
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
        let reading = Reading::carried(&text, sent);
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
        self.latest = Some(Page::new(text.clone(), reading, at));
        text
    }

    /// The area showed no text, so what comes next is read afresh.
    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

impl Page {
    fn new(text: String, reading: Reading, at: Instant) -> Self {
        Self {
            text,
            words: reading.words,
            carried: reading.end,
            numbers: started(reading.numbers, at),
            moved: None,
            waited: false,
        }
    }

    /// Whether a prompt carried the same words then and now. A number that
    /// grew or shrank moves the cut, which is not a change.
    fn holds(&self, reading: &Reading) -> bool {
        let end = self.carried.max(reading.end);
        self.words.get(..end) == reading.words.get(..end)
    }

    fn read(&mut self, text: String, reading: Reading, at: Instant) -> String {
        let stopped = |since: Instant| at.saturating_duration_since(since) >= STOPPED_AFTER;
        let (ready, jumped);
        if same_places(&self.numbers, &reading.numbers) {
            self.moved = None;
            jumped = follow(&mut self.numbers, reading.numbers, at);
            ready = self.numbers.iter().any(|number| {
                number.read != number.shown
                    && number.changed < at
                    && (number.was_steady || stopped(number.changed))
            });
        } else {
            // Only the places count: a clock among them never stands still.
            let last = self.moved.take();
            let since = last.as_ref().map_or(at, |moved| moved.since);
            let last = last.filter(|moved| same_places(&moved.numbers, &reading.numbers));
            ready = last.is_some() && stopped(since);
            let numbers;
            (numbers, jumped) = match last {
                Some(mut moved) => {
                    let jumped = follow(&mut moved.numbers, reading.numbers, at);
                    (moved.numbers, jumped)
                }
                None => (started(reading.numbers, at), false),
            };
            self.moved = Some(Moved { numbers, since });
        }
        // A number that jumps in this very reading may be misread, so the
        // change waits for the next one, and no longer.
        if ready && (!jumped || self.waited) {
            self.text = text;
            self.words = reading.words;
            self.carried = reading.end;
            if let Some(moved) = self.moved.take() {
                self.numbers = moved.numbers;
            }
            for number in &mut self.numbers {
                number.shown.clone_from(&number.read);
            }
            self.waited = false;
        } else {
            self.waited = ready;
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

fn same_places(numbers: &[Number], read: &[(usize, String)]) -> bool {
    let places = numbers.iter().map(|number| number.place);
    places.eq(read.iter().map(|(place, _)| *place))
}

/// Take in a reading of `numbers`, and say whether one changed that had been
/// standing still.
fn follow(numbers: &mut [Number], read: Vec<(usize, String)>, at: Instant) -> bool {
    let mut jumped = false;
    for (number, (_, read)) in numbers.iter_mut().zip(read) {
        if read != number.read {
            let stood = at.saturating_duration_since(number.changed);
            jumped |= stood >= STOPPED_AFTER;
            number.was_steady = stood >= STEADY_AFTER;
            number.changed = at;
            number.read = read;
        }
    }
    jumped
}

/// The letters and symbols of a text, and its numbers with their places among
/// them. Case, spacing and sentence punctuation, which recognition changes from
/// one reading to the next, belong to neither.
#[derive(Default)]
struct Reading {
    words: String,
    /// How much of the words a prompt carries.
    end: usize,
    numbers: Vec<(usize, String)>,
}

impl Reading {
    /// The words of `text`, and those of its numbers that `sent` carries.
    fn carried(text: &str, sent: &str) -> Self {
        let mut full = Self::of(text);
        let sent = Self::of(sent);
        full.end = sent.words.len().min(full.words.len());
        if full.end < full.words.len() {
            let places = |numbers: &[(usize, String)], end: usize| {
                let before = numbers.partition_point(|(place, _)| *place < end);
                let after = numbers.partition_point(|(place, _)| *place <= end);
                (before, after - before)
            };
            let (before, at_end) = places(&full.numbers, full.end);
            let (_, carried) = places(&sent.numbers, full.end);
            full.numbers.truncate(before + at_end.min(carried));
        }
        full
    }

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
