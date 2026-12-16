//! Chinese cue rules: vocatives, clause subjects, surnames, titles, places and
//! named things.

use super::detector::{Detector, NameKind};
use super::lexicon::{
    all_cjk, has, is_cjk, lexicon, CUE_AFTER, NICK_PREFIX, ORG_SUF, PLACE_PRE, PLACE_SUF, STOPC,
    SUR, TITLE_ZH, ZH_HIGH,
};
use super::text::{at, ends_any, occurrences, slice, string};

const VOCATIVE_END: &str = "，！？,!?";
const ASK_TRIGGER: &str = "跟对和找给叫";
const ASK_AFTER: &[&str] = &["说", "了吗", "吗", "呢", "。", "，"];
const TITLE_ALWAYS: &[&str] = &["公公", "掌柜", "师妹", "师兄", "总"];

fn common(s: &[char]) -> bool {
    lexicon().zh_common(&string(s))
}

/// Not a common word and does not start with one.
fn zh_ok(s: &[char]) -> bool {
    !common(s) && !(2..s.len()).any(|k| common(&s[..k]))
}

fn no_stop(s: &[char]) -> bool {
    !s.iter().any(|c| has(STOPC, *c))
}

fn suffix_kind(s: &[char]) -> NameKind {
    if ends_any(s, PLACE_SUF) || lexicon().zh_place(&string(s)) {
        NameKind::Place
    } else if ends_any(s, ORG_SUF) {
        NameKind::Organization
    } else {
        NameKind::Person
    }
}

impl Detector {
    pub(super) fn feed_zh(&mut self, idx: usize, ln: &[char]) {
        let lex = lexicon();
        let n = ln.len();
        // 1) vocative at line start: 「许嘉文，」
        let lead = ln.iter().take_while(|c| is_cjk(**c)).count();
        if (2..=4).contains(&lead) && lead < n && has(VOCATIVE_END, ln[lead]) {
            let s = &ln[..lead];
            if lex.zh_place(&string(s)) {
                self.add(s, 2.0, idx, NameKind::Place);
            } else if zh_ok(s) && no_stop(s) {
                self.add(s, 2.0, idx, NameKind::Person);
            }
        }
        // 2) line-start subject before a cue character: 「许嘉文说」
        for l in [4, 3, 2] {
            if n <= l || !all_cjk(&ln[..l]) || !has(CUE_AFTER, ln[l]) {
                continue;
            }
            let s = &ln[..l];
            if lex.zh_place(&string(s)) {
                self.add(s, 1.5, idx, NameKind::Place);
                break;
            }
            if zh_ok(s) && no_stop(s) {
                let kind = suffix_kind(s);
                let w = if kind == NameKind::Person { 1.5 } else { 2.0 };
                self.add(s, w, idx, kind);
                break;
            }
        }
        // 3) 跟/对/和 X 说 ; 叫 X
        let mut i = 0;
        while i < n {
            let hit = has(ASK_TRIGGER, ln[i])
                .then(|| {
                    [3, 2].into_iter().find(|&l| {
                        let e = i + 1 + l;
                        e <= n
                            && all_cjk(&ln[i + 1..e])
                            && (e == n || ASK_AFTER.iter().any(|a| at(ln, e, a)))
                    })
                })
                .flatten();
            let Some(l) = hit else {
                i += 1;
                continue;
            };
            let s = &ln[i + 1..i + 1 + l];
            if zh_ok(s) && no_stop(s) {
                self.add(s, 1.0, idx, NameKind::Person);
            }
            i += 1 + l;
        }
        self.feed_surnames(idx, ln);
        // 5) surname + title: 方总 宋公公 钱掌柜
        for t in TITLE_ZH {
            for p in occurrences_after_char(ln, t) {
                if !has(SUR, ln[p]) {
                    continue;
                }
                let s = &ln[p..p + 1 + t.chars().count()];
                if !common(s) || ends_any(s, TITLE_ALWAYS) {
                    self.add(s, 2.0, idx, NameKind::Person);
                }
            }
        }
        self.feed_places_v2(idx, ln);
        // 7) named things: X号 / X剑
        for suf in ORG_SUF {
            let sl = suf.chars().count();
            for m in occurrences(ln, suf) {
                let e = m + sl;
                for l in [3, 4] {
                    let s = slice(ln, e.saturating_sub(l), e);
                    let head = &s[..s.len().saturating_sub(sl)];
                    if s.len() == l
                        && all_cjk(s)
                        && head.len() >= 2
                        && !common(s)
                        && no_stop(head)
                        && !(e < n && common(&ln[e - 1..e + 1]))
                    {
                        let kind = if matches!(*suf, "剑" | "刀") {
                            NameKind::Thing
                        } else {
                            NameKind::Organization
                        };
                        self.add(s, 1.0, idx, kind);
                        break;
                    }
                }
            }
        }
    }

    /// 4) surname or 老/小/阿 prefix, skipping positions inside common words.
    fn feed_surnames(&mut self, idx: usize, ln: &[char]) {
        let n = ln.len();
        for i in 0..n {
            let ch = ln[i];
            let prefix = has(NICK_PREFIX, ch);
            if !(has(SUR, ch) || prefix) {
                continue;
            }
            let nick = prefix
                && i + 1 < n
                && has(SUR, ln[i + 1])
                && !ZH_HIGH.contains(&string(&ln[i..i + 2]).as_str());
            if !nick && [2, 3, 4].iter().any(|&k| common(slice(ln, i, i + k))) {
                continue; // 高兴 方便 黄金 马上
            }
            if nick {
                self.add(&ln[i..i + 2], 1.0, idx, NameKind::Person);
                continue;
            }
            if i > 0
                && (i.saturating_sub(3)..i)
                    .any(|j| common(slice(ln, j, i + 1)) || common(slice(ln, j, i + 2)))
            {
                continue; // the surname is inside a preceding word: 何必, 熊猫
            }
            let lens: &[usize] = if prefix && !has(SUR, ch) {
                &[2]
            } else {
                &[3, 2]
            };
            for &l in lens {
                let s = slice(ln, i, i + l);
                if s.len() != l || !all_cjk(s) || !no_stop(&s[1..]) || common(s) {
                    continue;
                }
                let rest = slice(ln, i + l, n);
                if TITLE_ZH.iter().any(|t| at(rest, 0, t)) {
                    continue;
                }
                self.add(s, 1.0, idx, NameKind::Person);
            }
        }
    }

    /// 6) places: X+suffix, a known place after a place preposition, 「X的人」.
    fn feed_places_v2(&mut self, idx: usize, ln: &[char]) {
        let lex = lexicon();
        for suf in PLACE_SUF {
            let sl = suf.chars().count();
            for m in occurrences(ln, suf) {
                let e = m + sl;
                for l in [4, 3, 2] {
                    let s = slice(ln, e.saturating_sub(l), e);
                    if s.len() == l
                        && all_cjk(s)
                        && no_stop(&s[..s.len().saturating_sub(sl)])
                        && !common(s)
                        && s.len() > sl
                    {
                        self.add(s, 1.0, idx, NameKind::Place);
                        break;
                    }
                }
            }
        }
        for pre in PLACE_PRE {
            for (start, len) in prefixed_runs(ln, pre) {
                let g = &ln[start..start + len];
                for l in [4, 3, 2] {
                    let s = slice(g, 0, l);
                    let known = lex.zh_place(&string(s));
                    if known
                        || (s.len() == l && ends_any(s, PLACE_SUF) && !common(s) && s.len() > 2)
                    {
                        self.add(s, 1.0, idx, NameKind::Place);
                        break;
                    }
                }
            }
        }
        let n = ln.len();
        let mut i = 0;
        while i < n {
            let hit = [3, 2]
                .into_iter()
                .find(|&l| i + l <= n && all_cjk(&ln[i..i + l]) && at(ln, i + l, "的人"));
            let Some(l) = hit else {
                i += 1;
                continue;
            };
            let s = &ln[i..i + l];
            if lex.zh_place(&string(s)) {
                self.add(s, 1.0, idx, NameKind::Place);
            }
            i += l + 2;
        }
    }
}

/// Positions `p` of non-overlapping matches of one CJK character followed by `t`.
fn occurrences_after_char(ln: &[char], t: &str) -> Vec<usize> {
    let tl = t.chars().count();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 + tl <= ln.len() {
        if is_cjk(ln[i]) && at(ln, i + 1, t) {
            out.push(i);
            i += 1 + tl;
        } else {
            i += 1;
        }
    }
    out
}

/// Non-overlapping matches of `pre` followed by 2-4 CJK characters: (start, length) of the run.
fn prefixed_runs(ln: &[char], pre: &str) -> Vec<(usize, usize)> {
    let pl = pre.chars().count();
    let mut out = Vec::new();
    let mut i = 0;
    while i + pl <= ln.len() {
        if at(ln, i, pre) {
            let run = ln[i + pl..]
                .iter()
                .take(4)
                .take_while(|c| is_cjk(**c))
                .count();
            if run >= 2 {
                out.push((i + pl, run));
                i += pl + run;
                continue;
            }
        }
        i += 1;
    }
    out
}
