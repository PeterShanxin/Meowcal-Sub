//! One session's name table: detects names, queues each for a single
//! rendering, and turns the rendered names found in a line into translation
//! hints.

use super::carrier::{carrier, extract, TargetScript};
use super::detector::{Detector, NameKind, SourceScript};
use super::lexicon::is_cjk;
use std::collections::VecDeque;

/// Most names one session keeps; later names are ignored.
const MAX_NAMES: usize = 400;
/// Candidates held before weak ones are dropped.
const MAX_CANDIDATES: usize = 20_000;
/// Most hints added to one translation request.
const MAX_HINTS: usize = 8;
/// Longest name taken from outside the rules (cloud detection).
const MAX_EXTERNAL_CHARS: usize = 40;

#[derive(Debug, Clone)]
struct Entry {
    surface: String,
    kind: NameKind,
    rendering: Option<String>,
    /// Added from cloud detection; the rules never take it back.
    external: bool,
    done: bool,
}

/// A rendering the caller should run through the translator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderJob {
    pub surface: String,
    pub kind: NameKind,
    /// The carrier sentence to translate.
    pub text: String,
}

pub struct NameTable {
    source: SourceScript,
    target: TargetScript,
    detector: Detector,
    line: usize,
    last_line: String,
    entries: Vec<Entry>,
    pending: VecDeque<String>,
}

/// Language tag to script, by primary subtag; `None` for other languages.
fn script_of(tag: &str) -> Option<TargetScript> {
    let tag = tag.trim().to_ascii_lowercase();
    let primary = tag.split(['-', '_']).next().unwrap_or_default();
    match primary {
        "zh" | "zhs" | "zht" => Some(TargetScript::Chinese),
        "en" => Some(TargetScript::English),
        _ => None,
    }
}

impl NameTable {
    /// A table for this language pair, or `None` when the pair is not
    /// Chinese to English or English to Chinese.
    pub fn for_pair(source_tag: &str, target_tag: &str) -> Option<Self> {
        let source = match script_of(source_tag)? {
            TargetScript::Chinese => SourceScript::Chinese,
            TargetScript::English => SourceScript::English,
        };
        let target = script_of(target_tag)?;
        let same = matches!(
            (source, target),
            (SourceScript::Chinese, TargetScript::Chinese)
                | (SourceScript::English, TargetScript::English)
        );
        (!same).then(|| Self::new(source, target))
    }

    pub fn new(source: SourceScript, target: TargetScript) -> Self {
        Self {
            source,
            target,
            detector: Detector::new(source),
            line: 0,
            last_line: String::new(),
            entries: Vec::new(),
            pending: VecDeque::new(),
        }
    }

    pub fn source(&self) -> SourceScript {
        self.source
    }

    /// Reads one subtitle line. A line still on screen from the last frame
    /// is skipped, so it counts once. Returns true when the line was new.
    pub fn observe(&mut self, line: &str) -> bool {
        let line = line.trim();
        if line.is_empty() || line == self.last_line {
            return false;
        }
        self.last_line = line.to_string();
        self.detector.feed(self.line, line);
        self.line += 1;
        if self.detector.candidate_count() > MAX_CANDIDATES {
            self.detector.prune_weak();
        }
        self.sync();
        true
    }

    /// Adds a name found outside the rules. It must appear in `seen`, a line
    /// the caller actually captured, so a detector cannot invent text.
    pub fn add_external(&mut self, surface: &str, kind: NameKind, seen: &str) -> bool {
        let surface = surface.trim();
        let count = surface.chars().count();
        let script_ok = match self.source {
            SourceScript::Chinese => surface.chars().any(is_cjk),
            SourceScript::English => surface.chars().any(|c| c.is_ascii_alphabetic()),
        };
        if count < 2
            || count > MAX_EXTERNAL_CHARS
            || !script_ok
            || !seen.contains(surface)
            || surface.contains('\n')
            || self.entries.iter().any(|e| e.surface == surface)
        {
            return false;
        }
        self.push(surface.to_string(), kind, true)
    }

    /// The next name to render, if any is waiting.
    pub fn next_render(&mut self) -> Option<RenderJob> {
        while let Some(surface) = self.pending.pop_front() {
            if let Some(entry) = self
                .entries
                .iter()
                .find(|e| e.surface == surface && !e.done)
            {
                return Some(RenderJob {
                    text: carrier(self.source, entry.kind, &entry.surface),
                    surface: entry.surface.clone(),
                    kind: entry.kind,
                });
            }
        }
        None
    }

    /// Puts a name back at the front of the queue, for when the translator
    /// was not ready to render it.
    pub fn requeue(&mut self, surface: &str) {
        if self.entries.iter().any(|e| e.surface == surface && !e.done) {
            self.pending.push_front(surface.to_string());
        }
    }

    pub fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }

    /// Stores the carrier's translation; `None` means rendering failed and the
    /// name is left out of hints.
    pub fn finish_render(&mut self, surface: &str, output: Option<&str>) {
        let target = self.target;
        if let Some(entry) = self.entries.iter_mut().find(|e| e.surface == surface) {
            entry.done = true;
            entry.rendering = output.and_then(|o| extract(target, entry.kind, o));
        }
    }

    /// Hints for the rendered names in `line`, longest name first, one
    /// "X 翻译成 Y" line each; `None` when the line holds none. The prompt
    /// router puts them under HY-MT's terminology heading.
    pub fn hints_for(&self, line: &str) -> Option<String> {
        let mut found: Vec<&Entry> = self
            .entries
            .iter()
            .filter(|e| e.rendering.is_some() && contains_name(line, &e.surface))
            .collect();
        found.sort_by_key(|e| std::cmp::Reverse(e.surface.chars().count()));
        let mut chosen: Vec<&Entry> = Vec::new();
        for entry in found {
            if chosen.iter().any(|c| c.surface.contains(&entry.surface)) {
                continue;
            }
            chosen.push(entry);
            if chosen.len() == MAX_HINTS {
                break;
            }
        }
        if chosen.is_empty() {
            return None;
        }
        let pairs: Vec<String> = chosen
            .iter()
            .filter_map(|e| {
                e.rendering
                    .as_ref()
                    .map(|r| format!("{} 翻译成 {}", e.surface, r))
            })
            .collect();
        (!pairs.is_empty()).then(|| pairs.join("\n"))
    }

    /// Names and renderings held now (for diagnostics and tests).
    pub fn snapshot(&self) -> Vec<(String, NameKind, Option<String>)> {
        self.entries
            .iter()
            .map(|e| (e.surface.clone(), e.kind, e.rendering.clone()))
            .collect()
    }

    fn sync(&mut self) {
        let accepted = self.detector.accepted();
        self.entries
            .retain(|e| e.external || accepted.iter().any(|a| a.surface == e.surface));
        for name in accepted {
            if !self.entries.iter().any(|e| e.surface == name.surface) {
                self.push(name.surface, name.kind, false);
            }
        }
    }

    fn push(&mut self, surface: String, kind: NameKind, external: bool) -> bool {
        if self.entries.len() >= MAX_NAMES {
            return false;
        }
        self.pending.push_back(surface.clone());
        self.entries.push(Entry {
            surface,
            kind,
            rendering: None,
            external,
            done: false,
        });
        true
    }
}

/// Whether `line` holds `name`; Latin names must stand as whole words.
fn contains_name(line: &str, name: &str) -> bool {
    if name.chars().any(is_cjk) {
        return line.contains(name);
    }
    let mut from = 0;
    while let Some(at) = line[from..].find(name) {
        let start = from + at;
        let end = start + name.len();
        let before = line[..start].chars().next_back();
        let after = line[end..].chars().next();
        let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
        if edge(before) && edge(after) {
            return true;
        }
        from = end;
    }
    false
}
