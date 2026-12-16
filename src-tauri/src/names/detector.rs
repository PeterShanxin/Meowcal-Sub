//! Session name detector: scores candidate names line by line and accepts a
//! candidate once its evidence across lines reaches two points.

use super::lexicon::lexicon;
use super::text::{chars, find, string};
use super::zh_more::{composite, norm_segments};
use super::zh_sets::{LOANWORDS, VSTART};
use std::collections::{BTreeMap, HashMap, HashSet};

/// What kind of thing a name is; it picks the carrier sentence that renders it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NameKind {
    Person,
    Place,
    Organization,
    Thing,
}

impl NameKind {
    #[cfg(test)]
    fn code(self) -> char {
        match self {
            Self::Person => 'p',
            Self::Place => 'l',
            Self::Organization => 'o',
            Self::Thing => 't',
        }
    }
}

/// A name the detector accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcceptedName {
    pub surface: String,
    pub kind: NameKind,
    /// Index of the line where the name was first seen.
    pub first_line: usize,
}

#[derive(Debug, Clone)]
pub(super) struct Candidate {
    lines: BTreeMap<usize, f64>,
    pub(super) score: f64,
    first: usize,
    kind: NameKind,
    pub(super) strong: u32,
}

/// Which script the session's source lines are in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceScript {
    Chinese,
    English,
}

pub struct Detector {
    pub(super) script: SourceScript,
    pub(super) candidates: HashMap<String, Candidate>,
    order: Vec<String>,
    accepted: Vec<String>,
    accepted_set: HashSet<String>,
    pub(super) lower_seen: HashSet<String>,
    /// Original and simplified chars of the segment being read (Chinese only).
    pub(super) orig: Vec<char>,
    pub(super) simp: Vec<char>,
    pub(super) in_segment: bool,
    pub(super) place_mode: bool,
}

const ACCEPT_SCORE: f64 = 2.0;

impl Detector {
    pub fn new(script: SourceScript) -> Self {
        Self {
            script,
            candidates: HashMap::new(),
            order: Vec::new(),
            accepted: Vec::new(),
            accepted_set: HashSet::new(),
            lower_seen: HashSet::new(),
            orig: Vec::new(),
            simp: Vec::new(),
            in_segment: false,
            place_mode: false,
        }
    }

    /// Names accepted so far; a longer name replaces the shorter ones inside it.
    pub fn accepted(&self) -> Vec<AcceptedName> {
        self.accepted
            .iter()
            .filter_map(|s| {
                self.candidates.get(s).map(|c| AcceptedName {
                    surface: s.clone(),
                    kind: c.kind,
                    first_line: c.first,
                })
            })
            .collect()
    }

    /// Number of candidates held, accepted or not.
    pub fn candidate_count(&self) -> usize {
        self.candidates.len()
    }

    /// Drops one-line weak candidates so a long session stays small.
    pub fn prune_weak(&mut self) {
        let accepted = &self.accepted_set;
        self.candidates
            .retain(|s, c| accepted.contains(s) || c.lines.len() > 1 || c.score >= 1.5);
        let candidates = &self.candidates;
        self.order.retain(|s| candidates.contains_key(s));
    }

    /// Reads one subtitle line and returns the names it newly accepted.
    pub fn feed(&mut self, idx: usize, line: &str) -> Vec<AcceptedName> {
        match self.script {
            SourceScript::English => {
                let ln = chars(line);
                self.feed_en(idx, &ln);
                self.accept_en()
            }
            SourceScript::Chinese => {
                let mut new = Vec::new();
                for (orig, simp) in norm_segments(line) {
                    self.orig = orig;
                    self.simp = simp.clone();
                    self.in_segment = true;
                    self.feed_zh(idx, &simp);
                    self.feed_tl(idx, &simp);
                    self.feed_title(idx, &simp);
                    self.feed_place(idx, &simp);
                    self.in_segment = false;
                    self.accept_zh(&mut new);
                }
                new
            }
        }
    }

    /// Adds evidence `w` for `s` on line `idx`.
    pub(super) fn add(&mut self, s: &[char], w: f64, idx: usize, kind: NameKind) {
        let lex = lexicon();
        if self.place_mode {
            // Place rule: only the left edge must not sit inside a common word.
            let Some(p) = find(&self.simp, s) else {
                return;
            };
            if p > 0
                && (1..=2).any(|k| {
                    let piece = &self.simp[p.saturating_sub(k)..=p];
                    piece.len() >= 2 && lex.zh_dict(&string(piece))
                })
            {
                return;
            }
            let surface = string(&self.orig[p..p + s.len()]);
            self.add_raw(surface, w, idx, kind);
            return;
        }
        let mut surface = string(s);
        if self.in_segment {
            if let Some(p) = find(&self.simp, s) {
                let end = p + s.len();
                let edge_in_word = (1..=2).any(|k| {
                    let left = &self.simp[p.saturating_sub(k)..=p];
                    let right = &self.simp[end - 1..(end + k).min(self.simp.len())];
                    (left.len() >= 2 && lex.zh_dict(&string(left)))
                        || (right.len() >= 2 && lex.zh_dict(&string(right)))
                });
                if edge_in_word {
                    return; // 魔王大人 -> 王大人
                }
                surface = string(&self.orig[p..end]);
            }
        }
        if kind == NameKind::Person {
            let plain = string(s);
            if s.first().is_some_and(|c| VSTART.contains(*c))
                || (s.len() >= 3 && composite(s))
                || LOANWORDS.contains(&plain.as_str())
            {
                return;
            }
        }
        self.add_raw(surface, w, idx, kind);
    }

    pub(super) fn add_raw(&mut self, surface: String, w: f64, idx: usize, kind: NameKind) {
        let cand = self.entry(surface, idx);
        let best = cand.lines.entry(idx).or_insert(w);
        if w > *best {
            *best = w;
        }
        cand.score = cand.lines.values().sum();
        if kind != NameKind::Person {
            cand.kind = kind;
        }
    }

    /// The candidate for `surface`, created with no evidence if new.
    pub(super) fn entry(&mut self, surface: String, idx: usize) -> &mut Candidate {
        if !self.candidates.contains_key(&surface) {
            self.order.push(surface.clone());
        }
        self.candidates.entry(surface).or_insert_with(|| Candidate {
            lines: BTreeMap::new(),
            score: 0.0,
            first: idx,
            kind: NameKind::Person,
            strong: 0,
        })
    }

    /// Candidates longest first, ties in the order they were first seen.
    fn by_length(&self) -> Vec<String> {
        let mut keys = self.order.clone();
        keys.sort_by_key(|k| std::cmp::Reverse(k.chars().count()));
        keys
    }

    fn accept_zh(&mut self, new: &mut Vec<AcceptedName>) {
        for s in self.by_length() {
            let Some(c) = self.candidates.get(&s) else {
                continue;
            };
            if c.score < ACCEPT_SCORE || self.accepted_set.contains(&s) {
                continue;
            }
            if self
                .accepted
                .iter()
                .any(|a| a != &s && a.contains(s.as_str()))
            {
                continue;
            }
            let inner: Vec<String> = self
                .accepted
                .iter()
                .filter(|a| *a != &s && s.contains(a.as_str()))
                .cloned()
                .collect();
            for a in inner {
                self.accepted.retain(|x| x != &a);
                self.accepted_set.remove(&a);
                new.retain(|x| x.surface != a);
            }
            self.accept(s, new);
        }
    }

    fn accept_en(&mut self) -> Vec<AcceptedName> {
        let mut new = Vec::new();
        for s in self.by_length() {
            let Some(c) = self.candidates.get(&s) else {
                continue;
            };
            if c.score < ACCEPT_SCORE || self.accepted_set.contains(&s) {
                continue;
            }
            if self.lower_seen.contains(&s.to_lowercase()) && !s.contains(' ') && c.strong < 2 {
                continue;
            }
            self.accept(s, &mut new);
        }
        new
    }

    fn accept(&mut self, s: String, new: &mut Vec<AcceptedName>) {
        if let Some(c) = self.candidates.get(&s) {
            new.push(AcceptedName {
                surface: s.clone(),
                kind: c.kind,
                first_line: c.first,
            });
        }
        self.accepted_set.insert(s.clone());
        self.accepted.push(s);
    }

    /// Kind code and accepted surfaces, for parity checks against the evaluation scripts.
    #[cfg(test)]
    pub(super) fn snapshot(&self) -> Vec<(String, char)> {
        self.accepted()
            .into_iter()
            .map(|n| (n.surface, n.kind.code()))
            .collect()
    }
}
