//! Place rules: a head before a place suffix (市, 县, 医院, 湖 ...) and a
//! transliterated name after "arrive at / located in".

use super::detector::{Detector, NameKind};
use super::lexicon::{all_cjk, has, lexicon, STOPC, STOPC_CUED, STOPW};
use super::text::{at, ends_any, occurrences, slice, string};
use super::zh_more::{composite, tl_ok, tl_runs};
use super::zh_sets::{CLF, PRE4, RIGHT_BAD, SUF4, SUFFIX_FOLLOW_OK, TL_PRE};

const CLAUSE_PUNCT: &str = "，。！？…";

/// `before` without a known place name at its end: 去东京新宿 -> 去东京.
fn strip_place(before: &[char]) -> &[char] {
    let lex = lexicon();
    for l in [4, 3, 2] {
        if before.len() >= l && lex.zh_place(&string(&before[before.len() - l..])) {
            return &before[..before.len() - l];
        }
    }
    before
}

fn place_cued(before: &[char]) -> bool {
    ends_any(strip_place(before), PRE4) || ends_any(before, PRE4)
}

impl Detector {
    pub(super) fn feed_place(&mut self, idx: usize, seg: &[char]) {
        self.place_mode = true;
        self.place_suffix(idx, seg);
        self.place_tl(idx, seg);
        self.place_mode = false;
    }

    fn place_head(seg: &[char], e: usize, suf: &str) -> Option<Vec<char>> {
        let lex = lexicon();
        let suf0 = suf.chars().next()?;
        for l in [5, 4, 3, 2] {
            if e < l {
                continue;
            }
            let h = &seg[e - l..e];
            let stop = if place_cued(&seg[..e - l]) {
                STOPC_CUED
            } else {
                STOPC
            };
            let hs = string(h);
            if !all_cjk(h)
                || h.iter().any(|c| has(stop, *c) || has(CLF, *c))
                || STOPW.contains(&hs.as_str())
            {
                continue;
            }
            if h.len() >= 3 {
                let mut tail = h[h.len() - 2..].to_vec();
                tail.push(suf0);
                if lex.zh_dict(&string(&tail)) {
                    continue; // the suffix ends a three-character word
                }
            }
            let known = lex.zh_place(&hs);
            if lex.zh_dict(&hs) && !known {
                continue;
            }
            if !known && (2..h.len()).any(|k| lex.zh_common(&string(&h[..k]))) {
                continue; // 日本山梨 -> try 山梨
            }
            if h.len() >= 3 && composite(h) {
                continue;
            }
            let lb = slice(seg, (e - l).saturating_sub(2), e - l + 1);
            if e > l
                && (lex.zh_dict(&string(&seg[e - l - 1..e - l + 1]))
                    || (lb.len() == 3 && lex.zh_dict(&string(lb))))
            {
                continue; // left edge inside a word: 位于湘野 keeps 湘野
            }
            return Some(h.to_vec());
        }
        None
    }

    fn place_suffix(&mut self, idx: usize, seg: &[char]) {
        let lex = lexicon();
        let mut used = Vec::new();
        for suf in SUF4 {
            let sl = suf.chars().count();
            for e in occurrences(seg, suf) {
                if used.contains(&e) || RIGHT_BAD.iter().any(|r| at(seg, e, r)) {
                    continue;
                }
                if e + sl < seg.len()
                    && sl == 1
                    && lex.zh_dict(&string(&seg[e..e + 2]))
                    && !has(SUFFIX_FOLLOW_OK, seg[e + 1])
                    && string(&seg[e..e + 2]) != "湖水"
                {
                    continue; // 城市 / 市场 / 山水: not a suffix here
                }
                let Some(head) = Self::place_head(seg, e, suf) else {
                    continue;
                };
                let mut s = head.clone();
                s.extend(suf.chars());
                let ss = string(&s);
                if lex.zh_dict(&ss) && !lex.zh_place(&ss) {
                    continue;
                }
                let before = &seg[..e - head.len()];
                // Strong when cued, alone on a clause or caption, or with a
                // transliterated head such as 尼斯湖 or 罗斯威尔市.
                let alone = string(seg).trim_matches(|c| CLAUSE_PUNCT.contains(c)) == ss;
                let w = if place_cued(before) || alone || (tl_ok(&head) && head.len() >= 2) {
                    2.0
                } else if lex.zh_place(&string(&head)) {
                    1.5
                } else {
                    1.0
                };
                used.push(e);
                self.add(&s, w, idx, NameKind::Place);
            }
        }
    }

    fn place_tl(&mut self, idx: usize, seg: &[char]) {
        for pre in TL_PRE {
            let pl = pre.chars().count();
            for m in occurrences(seg, pre) {
                let mut rest = &seg[m + pl..];
                if rest.first() == Some(&'了') {
                    rest = &rest[1..];
                }
                let Some((0, run)) = tl_runs(rest).into_iter().next() else {
                    continue;
                };
                if let Some(l) = (2..=run.len()).rev().find(|&l| tl_ok(&run[..l])) {
                    let s = run[..l].to_vec();
                    self.add(&s, 2.0, idx, NameKind::Place);
                }
            }
        }
    }
}
