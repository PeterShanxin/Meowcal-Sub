//! Reading order for horizontal Arabic-script OCR. The recognizer scans the
//! pixels from left to right, including the letters inside each Arabic word.

use super::detect::TextBox;
use icu_normalizer::ComposingNormalizer;
use icu_properties::props::{BidiClass, BidiMirroringGlyph, BidiPairedBracketType};
use icu_properties::CodePointMapData;

type Reading = (TextBox, (String, f32));

fn is_rtl(class: BidiClass) -> bool {
    matches!(class, BidiClass::ArabicLetter | BidiClass::RightToLeft)
}

fn is_number(class: BidiClass) -> bool {
    matches!(class, BidiClass::EuropeanNumber | BidiClass::ArabicNumber)
}

fn touches_punctuation(left: &str, right: &str, rtl: bool) -> bool {
    const STOPS: &[char] = &['،', '؛', '؟', '۔', '.', '!', '?', ',', ':', ';', '…'];
    if rtl {
        left.ends_with(STOPS)
            || left.ends_with(['(', '[', '«', '”', '’'])
            || right.starts_with([')', ']', '»', '“', '‘'])
    } else {
        right.starts_with(STOPS)
            || left.ends_with(['(', '[', '«', '“', '‘'])
            || right.starts_with([')', ']', '»', '”', '’'])
    }
}

pub(super) fn logical_rows(readings: impl Iterator<Item = Reading>) -> Vec<Reading> {
    let mut fragments: Vec<_> = readings.collect();
    fragments.sort_by_key(|(b, _)| b.y0 + b.y1);
    let mut rest = fragments.as_mut_slice();
    let mut rows = Vec::new();
    let shares_row = |a: &TextBox, b: &TextBox| {
        let overlap = a.y1.min(b.y1) - a.y0.max(b.y0);
        2 * overlap >= (a.y1 - a.y0).min(b.y1 - b.y0)
    };
    while let Some(&(first, _)) = rest.first() {
        // Compare against one box so a chain of small offsets cannot pull the
        // next subtitle row into this one. A short raised quote can sort
        // first, so measure against the tallest box that shares its row:
        // a baseline period overlaps the words even when it misses the quote.
        let anchor = rest.iter().take_while(|(b, _)| shares_row(&first, b)).fold(
            first,
            |tallest, (b, _)| {
                if b.y1 - b.y0 > tallest.y1 - tallest.y0 {
                    *b
                } else {
                    tallest
                }
            },
        );
        let count = rest
            .iter()
            .take_while(|(b, _)| shares_row(&anchor, b))
            .count();
        let (row, next) = rest.split_at_mut(count);
        row.sort_by_key(|(b, _)| b.x0);
        let (mut bounds, (_, mut confidence)) = row[0];
        let mut visual = String::new();
        let mut quotes = [('"', false), ('\'', false)];
        let classes = CodePointMapData::<BidiClass>::new();
        let rtl = row
            .iter()
            .any(|(_, (s, _))| s.chars().any(|c| is_rtl(classes.get(c))));
        for (b, (fragment, score)) in row {
            let mut text = fragment.as_str();
            // Both crops may report the same word separator.
            if !visual.is_empty() && (visual.ends_with(' ') || text.starts_with(' ')) {
                visual.truncate(visual.trim_end_matches(' ').len());
                visual.push(' ');
                text = text.trim_start_matches(' ');
            }
            // A straight quote has the same glyph on both sides. A boundary
            // just inside the quoted phrase needs no space.
            let inside_quote = quotes
                .iter()
                .any(|&(q, open)| open && (visual.ends_with(q) || text.starts_with(q)));
            if !visual.is_empty()
                && !inside_quote
                && !visual.ends_with(char::is_whitespace)
                && !text.starts_with(char::is_whitespace)
                && !touches_punctuation(&visual, text, rtl)
            {
                visual.push(' ');
            }
            visual.push_str(text);
            for (q, open) in &mut quotes {
                let count = text
                    .match_indices(*q)
                    .filter(|&(i, _)| {
                        *q != '\''
                            || !text[..i].ends_with(char::is_alphanumeric)
                            || !text[i + 1..].starts_with(char::is_alphanumeric)
                    })
                    .count();
                if count % 2 == 1 {
                    *open = !*open;
                }
            }
            bounds.x0 = bounds.x0.min(b.x0);
            bounds.x1 = bounds.x1.max(b.x1);
            bounds.y0 = bounds.y0.min(b.y0);
            bounds.y1 = bounds.y1.max(b.y1);
            bounds.confidence = weakest(bounds.confidence, b.confidence);
            confidence = weakest(confidence, *score);
        }
        // Reorder the whole row so an embedded Latin phrase can cross boxes.
        rows.push((bounds, (logical_text(&visual, rtl), confidence)));
        rest = next;
    }
    rows
}

fn weakest(a: f32, b: f32) -> f32 {
    if (0.0..=1.0).contains(&a) && (0.0..=1.0).contains(&b) {
        a.min(b)
    } else {
        f32::NAN
    }
}

struct Glyph<'a> {
    base: char,
    text: &'a str,
    class: BidiClass,
}

impl Glyph<'_> {
    fn ltr(&self) -> bool {
        self.class == BidiClass::LeftToRight || is_number(self.class)
    }

    fn write_logical(&self, base: char, output: &mut String) {
        // Move the visual glyph first. A ligature expands into letters that
        // are already in logical order, even inside a right-to-left run.
        if matches!(base, '\u{fb50}'..='\u{fdff}' | '\u{fe70}'..='\u{feff}') {
            output.extend(ComposingNormalizer::new_nfkc().normalize_iter(std::iter::once(base)));
        } else {
            output.push(base);
        }
        output.push_str(&self.text[self.base.len_utf8()..]);
    }
}

fn logical_text(visual: &str, rtl: bool) -> String {
    let classes = CodePointMapData::<BidiClass>::new();
    let mirrors = CodePointMapData::<BidiMirroringGlyph>::new();
    let mut glyphs = Vec::new();
    let mut chars = visual.char_indices().peekable();
    while let Some((start, base)) = chars.next() {
        // An accent is part of the preceding glyph even when that glyph moves.
        while chars
            .next_if(|(_, c)| classes.get(*c) == BidiClass::NonspacingMark)
            .is_some()
        {}
        let end = chars.peek().map_or(visual.len(), |(i, _)| *i);
        glyphs.push(Glyph {
            base,
            text: &visual[start..end],
            class: classes.get(base),
        });
    }
    let mut logical = String::with_capacity(visual.len());
    if !rtl {
        for glyph in glyphs {
            glyph.write_logical(glyph.base, &mut logical);
        }
        return logical;
    }
    for span in glyphs.split_mut(|g| is_rtl(g.class)) {
        resolve_ltr_span(span);
    }

    for run in glyphs.chunk_by(|a, b| a.ltr() == b.ltr()).rev() {
        if run[0].ltr() {
            for glyph in run {
                glyph.write_logical(glyph.base, &mut logical);
            }
        } else {
            for glyph in run.iter().rev() {
                let base = mirrors
                    .get(glyph.base)
                    .mirroring_glyph
                    .unwrap_or(glyph.base);
                glyph.write_logical(base, &mut logical);
            }
        }
    }
    logical
}

fn resolve_numbers(span: &mut [Glyph<'_>]) {
    // W4: a single separator between matching numeric classes is internal.
    for i in 1..span.len().saturating_sub(1) {
        let class = span[i - 1].class;
        if is_number(class)
            && span[i + 1].class == class
            && (span[i].class == BidiClass::CommonSeparator
                || (span[i].class == BidiClass::EuropeanSeparator
                    && class == BidiClass::EuropeanNumber))
        {
            span[i].class = class;
        }
    }

    // W5 attaches a consecutive group of terminators to an adjacent number.
    // For inverse OCR, include Arabic-Indic digits and attached signs as well.
    let affix = |g: &Glyph<'_>| {
        matches!(
            g.class,
            BidiClass::EuropeanTerminator | BidiClass::EuropeanSeparator
        )
    };
    let mut i = 0;
    while i < span.len() {
        if !affix(&span[i]) {
            i += 1;
            continue;
        }
        let start = i;
        while i < span.len() && affix(&span[i]) {
            i += 1;
        }
        let adjacent = span[..start].last().into_iter().chain(span.get(i));
        if let Some(class) = adjacent.map(|g| g.class).find(|&c| is_number(c)) {
            for glyph in &mut span[start..i] {
                glyph.class = class;
            }
        }
    }

    // RTL renderers can draw a unary minus on the right. OCR has no embedding
    // levels, so read a minus on either edge as a leading sign. A hyphen
    // directly followed by a Latin word can belong to a name such as 5-Pro.
    let mut runs = span.chunk_by_mut(|a, b| a.class == b.class).peekable();
    while let Some(number) = runs.next() {
        if is_number(number[0].class)
            && number.last().is_some_and(|g| matches!(g.base, '-' | '−'))
            && runs
                .peek()
                .is_none_or(|next| next[0].class != BidiClass::LeftToRight)
        {
            number.rotate_right(1);
        }
    }
}

/// Keep paired brackets around Latin text, and keep separators inside a run.
/// Leading and trailing sentence punctuation inherit the row's RTL direction.
fn resolve_ltr_span(span: &mut [Glyph<'_>]) {
    resolve_numbers(span);
    let mirrors = CodePointMapData::<BidiMirroringGlyph>::new();
    let mut opens = Vec::new();
    let mut last_letter = None;
    for i in 0..span.len() {
        let bracket = mirrors.get(span[i].base);
        match bracket.paired_bracket_type {
            BidiPairedBracketType::Open => opens.push((span[i].base, i)),
            BidiPairedBracketType::Close => {
                if let Some((_, start)) = opens
                    .pop()
                    .filter(|(c, _)| Some(*c) == bracket.mirroring_glyph)
                {
                    if last_letter.is_some_and(|n| n > start) {
                        span[start].class = BidiClass::LeftToRight;
                        span[i].class = BidiClass::LeftToRight;
                    }
                }
            }
            _ if span[i].class == BidiClass::LeftToRight => last_letter = Some(i),
            // European numbers after a Latin word continue its phrase, as in
            // Luma 27. Arabic numbers keep their own run (Unicode bidi W7).
            _ if span[i].class == BidiClass::EuropeanNumber && last_letter.is_some() => {
                span[i].class = BidiClass::LeftToRight;
                last_letter = Some(i);
            }
            _ => (),
        }
    }
    let mut previous: Option<usize> = None;
    for i in 0..span.len() {
        if !span[i].ltr() {
            continue;
        }
        if let Some(left) = previous {
            let gap = left + 1..i;
            // Two Latin words share the intervening space. Separate numbers
            // in RTL speech keep their own runs.
            if span[left].class == BidiClass::LeftToRight && span[i].class == BidiClass::LeftToRight
            {
                for glyph in &mut span[gap] {
                    glyph.class = BidiClass::LeftToRight;
                }
            }
        }
        previous = Some(i);
    }
}

#[cfg(test)]
#[path = "arabic_tests.rs"]
mod tests;
