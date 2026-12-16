//! English rules: capitalised words and phrases away from sentence starts,
//! vocatives, and names after a title.

use super::detector::{Detector, NameKind};
use super::lexicon::lexicon;
use super::text::string;

const EN_STOP: &[&str] = &[
    "I", "I'm", "I'll", "I've", "I'd", "It", "It's", "The", "A", "An", "We", "We'll", "He", "She",
    "They", "You", "Tell", "Thank", "Thanks", "Where", "What", "Why", "How", "Who", "When", "Okay",
    "OK", "Yes", "No", "Mr", "Mrs", "Ms", "Dr", "Doctor", "Captain", "Sir", "Madam", "Hello", "Hi",
    "Hey", "Good", "Please", "Don't", "Did", "Do", "Is", "Are", "Was", "This", "That", "There",
    "These", "Those", "Then", "Let", "Let's", "Go", "Come", "Wait", "Look", "Listen", "Maybe",
    "Sorry", "God", "Lord", "My", "Our", "Your", "His", "Her", "Their", "Its", "Oh", "Ah", "Well",
    "So", "And", "But", "Or", "If", "Not", "Now", "Get", "Give", "Make", "Take", "Stop", "Keep",
    "Run", "Hold",
];
const EN_TITLES: &[&str] = &[
    "Detective",
    "Mr",
    "Mrs",
    "Ms",
    "Dr",
    "Doctor",
    "Captain",
    "Inspector",
    "Judge",
    "Officer",
    "Sergeant",
    "Agent",
    "Professor",
    "Uncle",
    "Aunt",
    "Lady",
    "Sir",
    "Lord",
    "King",
    "Queen",
    "Prince",
    "Princess",
];
const EN_TIME: &[&str] = &[
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
    "January",
    "February",
    "March",
    "April",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
    "Christmas",
    "Easter",
];
const EN_DISCOURSE: &[&str] = &[
    "mom",
    "mum",
    "dad",
    "mother",
    "father",
    "grandma",
    "grandpa",
    "granny",
    "son",
    "daughter",
    "honey",
    "babe",
    "baby",
    "sweetie",
    "darling",
    "dear",
    "boss",
    "kid",
    "kids",
    "buddy",
    "man",
    "dude",
    "guys",
    "folks",
    "everyone",
    "sis",
    "bro",
    "well",
    "sorry",
    "look",
    "okay",
    "ok",
    "fine",
    "wait",
    "listen",
    "now",
    "so",
    "yes",
    "no",
    "oh",
    "hey",
    "right",
    "sure",
    "please",
    "thanks",
    "alright",
    "anyway",
    "honestly",
    "seriously",
    "actually",
    "still",
    "then",
    "again",
    "first",
    "finally",
    "also",
    "clear",
    "quick",
    "quiet",
    "easy",
    "careful",
    "enough",
    "true",
    "safe",
    "gone",
    "go",
    "come",
    "stop",
    "run",
    "hurry",
    "help",
    "nothing",
    "nobody",
    "everybody",
    "somebody",
    "someone",
    "good",
    "great",
    "nice",
    "perfect",
    "really",
    "exactly",
    "agreed",
    "done",
    "ready",
];
const PLACE_PREP: &[&str] = &["to", "in", "from", "at", "near", "of"];

/// Word tokens: `[A-Za-z][A-Za-z']*` or a run of digits, as (start, end).
fn tokens(ln: &[char]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < ln.len() {
        let c = ln[i];
        let end = if c.is_ascii_alphabetic() {
            i + 1
                + ln[i + 1..]
                    .iter()
                    .take_while(|c| c.is_ascii_alphabetic() || **c == '\'')
                    .count()
        } else if c.is_ascii_digit() {
            i + ln[i..].iter().take_while(|c| c.is_ascii_digit()).count()
        } else {
            i += 1;
            continue;
        };
        out.push((i, end));
        i = end;
    }
    out
}

fn is_lower(w: &str) -> bool {
    w.chars().any(|c| c.is_ascii_alphabetic()) && !w.chars().any(|c| c.is_ascii_uppercase())
}

fn base(w: &str) -> &str {
    w.strip_suffix("'s").unwrap_or(w)
}

fn rstrip(s: &[char]) -> &[char] {
    let n = s
        .iter()
        .rposition(|c| !c.is_whitespace())
        .map_or(0, |p| p + 1);
    &s[..n]
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// `before` ends with a place preposition, optionally followed by "the": "went to the".
fn after_place_prep(before: &[char]) -> bool {
    let ends_prep = |s: &[char]| {
        let s = string(s);
        PLACE_PREP.iter().any(|p| {
            s.strip_suffix(p)
                .is_some_and(|head| !head.chars().next_back().is_some_and(is_word_char))
        })
    };
    if ends_prep(before) {
        return true;
    }
    let s = string(before);
    s.strip_suffix("the")
        .is_some_and(|head| ends_prep(&head.trim_end().chars().collect::<Vec<_>>()))
}

/// The line ends with ", <word>" and optional end punctuation: "..., Will."
fn vocative_end(ln: &[char], w: &str) -> bool {
    let mut s = string(ln).trim_end().to_string();
    if s.ends_with(['.', '!', '?']) {
        s.pop();
    }
    let s = s.trim_end();
    s.strip_suffix(w)
        .is_some_and(|head| head.trim_end().ends_with(','))
}

impl Detector {
    pub(super) fn feed_en(&mut self, idx: usize, ln: &[char]) {
        let lex = lexicon();
        let toks = tokens(ln);
        for &(s, e) in &toks {
            let w = string(&ln[s..e]);
            if is_lower(&w) && s > 0 {
                let prev = rstrip(&ln[..s]).last();
                if prev.is_some_and(|c| !".!?".contains(*c)) {
                    self.lower_seen.insert(w);
                }
            }
        }
        let mut i = 0;
        while i < toks.len() {
            let (ms, me) = toks[i];
            let w = string(&ln[ms..me]);
            let b0 = base(&w).to_string();
            if !b0.starts_with(|c: char| c.is_ascii_uppercase()) {
                i += 1;
                continue;
            }
            let before = rstrip(&ln[..ms]);
            let initial = before.last().is_none_or(|c| ".!?:\"".contains(*c));
            let prev_run = before
                .iter()
                .rev()
                .take_while(|c| c.is_ascii_alphabetic() || **c == '\'')
                .count();
            let mut after_title = prev_run > 0
                && EN_TITLES.contains(&string(&before[before.len() - prev_run..]).as_str());
            // A phrase: a run of capitalised tokens, or a number after one.
            let mut j = i + 1;
            let mut parts = vec![b0.clone()];
            while j < toks.len() {
                if string(&ln[toks[j - 1].1..toks[j].0]) != " " {
                    break;
                }
                let nw = string(&ln[toks[j].0..toks[j].1]);
                let nb = base(&nw).to_string();
                let digit = !nb.is_empty() && nb.chars().all(|c| c.is_ascii_digit());
                if nb.starts_with(|c: char| c.is_ascii_uppercase()) || (digit && parts.len() == 1) {
                    parts.push(nb);
                    j += 1;
                } else {
                    break;
                }
            }
            let is_title = EN_TITLES.contains(&b0.as_str());
            if is_title && parts.len() > 1 {
                parts.remove(0); // Detective Lane -> Lane
                after_title = true;
            }
            let stop = |p: &String| EN_STOP.contains(&p.as_str()) || EN_TIME.contains(&p.as_str());
            if parts.len() > 1 && !parts.iter().any(stop) {
                let w = if !initial || after_title { 2.0 } else { 1.5 };
                self.add_raw(parts.join(" "), w, idx, NameKind::Organization);
                i = j;
                continue;
            }
            i = if is_title { j } else { i + 1 };
            let b = parts[0].clone();
            if stop(&b)
                || (EN_TITLES.contains(&b.as_str()) && !after_title)
                || b.chars().all(|c| c.is_ascii_digit())
            {
                continue;
            }
            let low = b.to_lowercase();
            let common = lex.en_common(&low);
            let discourse = EN_DISCOURSE.contains(&low.as_str());
            let sc = if initial && ln.get(me) == Some(&',') {
                if common && !discourse {
                    self.entry(b.clone(), idx).strong += 2;
                }
                if discourse {
                    0.0
                } else {
                    2.0
                }
            } else if !initial && vocative_end(ln, &w) {
                if !discourse {
                    self.entry(b.clone(), idx).strong += 2;
                }
                if discourse {
                    0.0
                } else {
                    2.0
                }
            } else if after_title {
                2.0
            } else if !initial {
                if common {
                    1.0
                } else {
                    1.5
                }
            } else if common {
                0.0
            } else {
                1.0
            };
            if sc > 0.0 {
                let kind = if after_place_prep(before) {
                    NameKind::Place
                } else {
                    NameKind::Person
                };
                self.add_raw(b, sc, idx, kind);
            }
        }
    }
}
