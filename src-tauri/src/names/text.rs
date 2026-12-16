//! Char-indexed string helpers: the rules index lines by character, not byte.

pub(super) fn chars(s: &str) -> Vec<char> {
    s.chars().collect()
}

pub(super) fn string(s: &[char]) -> String {
    s.iter().collect()
}

/// First position of `needle` in `hay`.
pub(super) fn find(hay: &[char], needle: &[char]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    if needle.len() > hay.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle)
}

/// Whether `hay` holds `pat` starting at `pos`.
pub(super) fn at(hay: &[char], pos: usize, pat: &str) -> bool {
    let mut i = pos;
    for c in pat.chars() {
        if hay.get(i) != Some(&c) {
            return false;
        }
        i += 1;
    }
    true
}

pub(super) fn ends(hay: &[char], pat: &str) -> bool {
    let n = pat.chars().count();
    n <= hay.len() && at(hay, hay.len() - n, pat)
}

pub(super) fn ends_any(hay: &[char], pats: &[&str]) -> bool {
    pats.iter().any(|p| ends(hay, p))
}

pub(super) fn starts_any(hay: &[char], pats: &[&str]) -> bool {
    pats.iter().any(|p| at(hay, 0, p))
}

/// Start positions of non-overlapping occurrences of `pat`, left to right.
pub(super) fn occurrences(hay: &[char], pat: &str) -> Vec<usize> {
    let n = pat.chars().count();
    let mut out = Vec::new();
    let mut i = 0;
    while n > 0 && i + n <= hay.len() {
        if at(hay, i, pat) {
            out.push(i);
            i += n;
        } else {
            i += 1;
        }
    }
    out
}

/// `hay[a..b]` clipped to the slice, like a Python slice with non-negative bounds.
pub(super) fn slice(hay: &[char], a: usize, b: usize) -> &[char] {
    let b = b.min(hay.len());
    &hay[a.min(b)..b]
}
