//! Subtitle clause splitting, transliterated names and title-marked names.

use super::detector::{Detector, NameKind};
use super::lexicon::{all_cjk, has, is_cjk, lexicon, CUE_AFTER, STOPC, STOPW};
use super::text::{ends_any, occurrences, slice, starts_any, string};
use super::zh_sets::{
    t2s, LOANWORDS, NAME_INTRO, PLACE_AFTER, PLACE_PRE_ROLE, PLACE_SUF2, PUNCT, ROLES,
    STRONG_PLACE_SUF, TITLES, TLC, TL_STRONG,
};

const OPEN_WRAP: &str = "（(【[";
const CLOSE_WRAP: &str = "）)】]";
const CLAUSE_END: &str = "？！…，。";

/// True if `s` splits fully into common words and function characters, with at
/// least one word: 说起来 = 说 + 起来.
pub(super) fn composite(s: &[char]) -> bool {
    let lex = lexicon();
    let n = s.len();
    let mut ok = vec![false; n + 1];
    let mut multi = vec![false; n + 1];
    ok[0] = true;
    for i in 0..n {
        if !ok[i] {
            continue;
        }
        for j in i + 1..=n {
            let piece = &s[i..j];
            let good = (piece.len() >= 2 && lex.zh_common(&string(piece)))
                || (piece.len() == 1 && has(STOPC, piece[0]));
            if good && (!ok[j] || !multi[j]) {
                ok[j] = true;
                multi[j] = multi[j] || multi[i] || piece.len() >= 2;
            }
        }
    }
    ok[n] && multi[n] && !lex.zh_place(&string(s))
}

/// A subtitle line as clause segments, each as (original, simplified) chars:
/// strips a wrapping bracket pair, splits dialogue dashes and spaced clauses.
pub(super) fn norm_segments(line: &str) -> Vec<(Vec<char>, Vec<char>)> {
    let mut ln: Vec<char> = line.trim().chars().collect();
    if ln.len() >= 2 && has(OPEN_WRAP, ln[0]) && has(CLOSE_WRAP, ln[ln.len() - 1]) {
        ln = ln[1..ln.len() - 1].to_vec();
    }
    let mut segs = Vec::new();
    for part in split_dashes(&ln) {
        let part = trim(&part);
        for q in split_spaced_clauses(&part) {
            let q = trim(&q);
            if !q.is_empty() {
                let simp = q.iter().map(|c| t2s(*c)).collect();
                segs.push((q, simp));
            }
        }
    }
    segs
}

fn trim(s: &[char]) -> Vec<char> {
    string(s).trim().chars().collect()
}

/// Splits on `-` at the start or after whitespace, eating the whitespace around it.
fn split_dashes(ln: &[char]) -> Vec<Vec<char>> {
    let mut parts = Vec::new();
    let (mut from, mut k) = (0, 0);
    while k < ln.len() {
        let start = if k == 0 && ln[0] == '-' {
            Some(1)
        } else if ln[k].is_whitespace() && ln.get(k + 1) == Some(&'-') {
            Some(k + 2)
        } else {
            None
        };
        let Some(mut end) = start else {
            k += 1;
            continue;
        };
        while end < ln.len() && ln[end].is_whitespace() {
            end += 1;
        }
        parts.push(ln[from..k].to_vec());
        from = end;
        k = end.max(k + 1);
    }
    parts.push(ln[from..].to_vec());
    parts
}

/// Splits whitespace runs that sit between a clause end or CJK character and a CJK character.
fn split_spaced_clauses(p: &[char]) -> Vec<Vec<char>> {
    let mut parts = Vec::new();
    let (mut from, mut k) = (0, 1);
    while k < p.len() {
        let prev = p[k - 1];
        if !p[k].is_whitespace() || !(is_cjk(prev) || has(CLAUSE_END, prev)) {
            k += 1;
            continue;
        }
        let mut r = k;
        while r < p.len() && p[r].is_whitespace() {
            r += 1;
        }
        if r < p.len() && is_cjk(p[r]) {
            parts.push(p[from..k].to_vec());
            from = r;
        }
        k = r;
    }
    parts.push(p[from..].to_vec());
    parts
}

/// Non-overlapping runs of 2-5 transliteration characters: (start, run).
pub(super) fn tl_runs(seg: &[char]) -> Vec<(usize, Vec<char>)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < seg.len() {
        let run = seg[i..]
            .iter()
            .take(5)
            .take_while(|c| has(TLC, **c))
            .count();
        if run >= 2 {
            out.push((i, seg[i..i + run].to_vec()));
            i += run;
        } else {
            i += 1;
        }
    }
    out
}

pub(super) fn tl_ok(s: &[char]) -> bool {
    let lex = lexicon();
    let st = string(s);
    if LOANWORDS.contains(&st.as_str()) || STOPW.contains(&st.as_str()) {
        return false;
    }
    if lex.zh_dict(&st) && !lex.zh_place(&st) {
        return false;
    }
    s.iter().any(|c| has(TL_STRONG, *c)) && !s.iter().any(|c| has(STOPC, *c))
}

impl Detector {
    pub(super) fn feed_tl(&mut self, idx: usize, seg: &[char]) {
        for (st, run) in tl_runs(seg) {
            // The longest transliteration-like piece of the run.
            let cand = (2..=run.len()).rev().find_map(|l| {
                (0..=run.len() - l)
                    .find(|&i| tl_ok(&run[i..i + l]))
                    .map(|i| (st + i, l))
            });
            let Some((p, l)) = cand else {
                continue;
            };
            let s = seg[p..p + l].to_vec();
            let (before, after) = (&seg[..p], &seg[p + l..]);
            let (mut w, mut kind) = (1.0, NameKind::Person);
            if starts_any(after, PLACE_SUF2)
                || starts_any(after, PLACE_AFTER)
                || ends_any(before, PLACE_PRE_ROLE)
                || ends_any(before, &["都"])
            {
                (w, kind) = (2.0, NameKind::Place);
            } else if starts_any(after, TITLES) || ends_any(before, ROLES) {
                w = 2.0;
            } else if (before.is_empty() && (after.is_empty() || has(PUNCT, after[0])))
                || (after.is_empty() && before.last().is_none_or(|c| "，,".contains(*c)))
            {
                w = 2.0; // vocative, or the name alone on a clause
            } else if ends_any(before, NAME_INTRO)
                || (before.is_empty() && after.first().is_some_and(|c| has(CUE_AFTER, *c)))
            {
                w = 2.0; // 名叫X ; X as clause subject: 埃维希就会…
            }
            self.add(&s, w, idx, kind);
        }
    }

    pub(super) fn feed_title(&mut self, idx: usize, seg: &[char]) {
        let lex = lexicon();
        // 「X大人」「X同学」「X酱」
        for t in TITLES {
            for m in occurrences(seg, t) {
                for l in [3, 2] {
                    let h = slice(seg, m.saturating_sub(l), m);
                    if h.len() != l || !all_cjk(h) || h.iter().any(|c| has(STOPC, *c)) {
                        continue;
                    }
                    let hs = string(h);
                    if lex.zh_dict(&hs)
                        || STOPW.contains(&hs.as_str())
                        || LOANWORDS.contains(&hs.as_str())
                        || (1..l.saturating_sub(1)).any(|k| lex.zh_dict(&string(&h[k..])))
                    {
                        continue;
                    }
                    if ends_any(h, ROLES) {
                        continue;
                    }
                    let h = h.to_vec();
                    self.add(&h, 1.5, idx, NameKind::Person);
                    break;
                }
            }
        }
        // X诸国 / X王国 / X地区: places
        for suf in PLACE_SUF2 {
            for m in occurrences(seg, suf) {
                for l in [2, 3] {
                    let h = slice(seg, m.saturating_sub(l), m);
                    if h.len() != l
                        || !all_cjk(h)
                        || h.iter().any(|c| has(STOPC, *c))
                        || STOPW.contains(&string(h).as_str())
                    {
                        continue;
                    }
                    let mut s = h.to_vec();
                    s.extend(suf.chars());
                    if !lex.zh_dict(&string(&s)) {
                        let w = if STRONG_PLACE_SUF.contains(suf) {
                            2.0
                        } else {
                            1.5
                        };
                        self.add(&s, w, idx, NameKind::Place);
                    }
                    break;
                }
            }
        }
    }
}
