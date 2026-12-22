//! Reads a whole-screen frame as a few horizontal bands.
//!
//! Core reads one picture at a time. A whole screen read in one request holds
//! every subtitle area up for as long as it takes; a band is short enough to
//! fit between their reads, and a scan takes one band at a time. Only the parts of a band whose picture
//! changed since it was last read are read again; the lines in the rest are
//! remembered. On a desktop full of still text that is most of the work a scan
//! would do.

use crate::ocr::scout::ScoutLine;
use crate::ocr::{CoreOcr, OcrError, RecognitionMode};

/// Share of the frame's height one band covers, and how far the next starts
/// below it. The overlap is taller than any subtitle line, so every line is
/// whole in at least one band.
const BAND: f32 = 0.30;
const STEP: f32 = 0.20;
/// A frame shorter than this is read in one piece.
const WHOLE_BELOW: u32 = 400;
/// Side of the squares a band's picture is averaged over, in pixels.
const CELL: usize = 16;
/// How far a square's brightness may drift before the band counts as
/// changed. Video noise stays under it; a line of text appearing does not.
const DRIFT: u8 = 5;
/// A line this close to a band's cut edge may be cut itself.
const EDGE: f32 = 2.0;

pub(crate) type Failure = (OcrError, &'static str);

#[derive(Default)]
struct Band {
    look: Vec<u8>,
    lines: Vec<ScoutLine>,
}

/// What the bands looked like, and read as, the last time each was read.
#[derive(Default)]
pub(crate) struct Bands {
    /// The frame size the bands were last read at.
    size: (u32, u32),
    bands: Vec<Band>,
}

impl Bands {
    /// Read band `index` of a frame `height` pixels tall. `band` holds that
    /// band's rows, `width` pixels wide.
    pub(crate) async fn read(
        &mut self,
        index: usize,
        band: &[u8],
        width: u32,
        height: u32,
        ocr: &CoreOcr,
        mode: RecognitionMode,
    ) -> Result<(), Failure> {
        let spans = spans(height);
        if self.size != (width, height) || self.bands.len() != spans.len() {
            // Lines remembered at another size are in the wrong place.
            self.size = (width, height);
            self.bands = spans.iter().map(|_| Band::default()).collect();
        }
        let Some(&(top, bottom)) = spans.get(index) else {
            return Ok(());
        };
        if band.len() != (bottom - top) as usize * width as usize * 4 {
            return Err((
                OcrError::InvalidImage("scan band".to_owned()),
                "Subtitle scan failed",
            ));
        }
        let look = look(band, width as usize);
        let columns = (width as usize).div_ceil(CELL);
        let before = std::mem::take(&mut self.bands[index]);
        let Some((dirty, kept)) = dirty(&before, &look, columns, top as f32) else {
            self.bands[index] = before;
            return Ok(());
        };
        // Read only what changed: text that is still there is remembered,
        // and reading it again is most of what a scan would cost.
        let masked = mask(band, width as usize, &dirty, columns);
        // The scout judges what stands still; a scan sees each part too rarely.
        let result = mode
            .recognize(ocr, &masked, width, bottom - top, &mut Default::default())
            .await?;
        if result.boxes.len() != result.lines.len() || result.frame_width <= 0.0 {
            return Ok(());
        }
        let scale = width as f32 / result.frame_width;
        let (first, last) = (index == 0, index + 1 == spans.len());
        let mut lines = kept;
        lines.extend(
            result
                .lines
                .iter()
                .zip(&result.boxes)
                .map(|(text, area)| ScoutLine {
                    text: text.clone(),
                    x: area.x * scale,
                    y: area.y * scale + top as f32,
                    width: area.width * scale,
                    height: area.height * scale,
                })
                .filter(|line| {
                    (first || line.y - top as f32 > EDGE)
                        && (last || bottom as f32 - (line.y + line.height) > EDGE)
                }),
        );
        self.bands[index] = Band { look, lines };
        Ok(())
    }

    /// Every line the bands hold, in the frame's own pixels.
    pub(crate) fn lines(&self) -> Vec<ScoutLine> {
        merge(self.bands.iter().flat_map(|band| band.lines.iter()))
    }
}

/// The rows each band covers, top to bottom, the last one ending at the
/// frame's last row.
pub(crate) fn spans(height: u32) -> Vec<(u32, u32)> {
    if height < WHOLE_BELOW {
        return vec![(0, height)];
    }
    let band = (height as f32 * BAND).round() as u32;
    let step = (height as f32 * STEP).round().max(1.0) as u32;
    let mut spans = Vec::new();
    let mut top = 0;
    while top + band < height {
        spans.push((top, top + band));
        top += step;
    }
    spans.push((height - band, height));
    spans
}

/// A band's picture, averaged over squares.
fn look(band: &[u8], width: usize) -> Vec<u8> {
    let rows = band.len() / (width * 4).max(1);
    let mut look = Vec::with_capacity((rows / CELL + 1) * (width / CELL + 1));
    for cell_top in (0..rows).step_by(CELL) {
        for cell_left in (0..width).step_by(CELL) {
            let (mut sum, mut count) = (0u32, 0u32);
            // Every fourth pixel of every fourth row says enough.
            for y in (cell_top..(cell_top + CELL).min(rows)).step_by(4) {
                for x in (cell_left..(cell_left + CELL).min(width)).step_by(4) {
                    // Green carries most of what the eye calls brightness.
                    sum += u32::from(band[(y * width + x) * 4 + 1]);
                    count += 1;
                }
            }
            look.push((sum / count.max(1)) as u8);
        }
    }
    look
}

/// The squares of a band that must be read again, and the remembered lines
/// that need not be. `None` when nothing changed. A line any part of which
/// changed is read again whole, so no line is ever read in pieces.
fn dirty(band: &Band, now: &[u8], columns: usize, top: f32) -> Option<(Vec<bool>, Vec<ScoutLine>)> {
    if band.look.len() != now.len() || columns == 0 {
        return Some((vec![true; now.len()], Vec::new()));
    }
    let rows = now.len() / columns;
    let mut dirty = vec![false; now.len()];
    let mut any = false;
    for (cell, (before, now)) in band.look.iter().zip(now).enumerate() {
        if before.abs_diff(*now) > DRIFT {
            any = true;
            // A glyph's edge reaches into the squares around the one it moved.
            spread(&mut dirty, columns, rows, cell % columns, cell / columns, 1);
        }
    }
    if !any {
        return None;
    }
    let squares = |line: &ScoutLine| {
        let left = (line.x.max(0.0) as usize / CELL).min(columns - 1);
        let right = ((line.x + line.width).max(0.0) as usize / CELL).min(columns - 1);
        let above = ((line.y - top).max(0.0) as usize / CELL).min(rows.saturating_sub(1));
        let below =
            ((line.y - top + line.height).max(0.0) as usize / CELL).min(rows.saturating_sub(1));
        (left, right, above, below)
    };
    let mut kept: Vec<ScoutLine> = band.lines.clone();
    loop {
        let before = kept.len();
        kept.retain(|line| {
            let (left, right, above, below) = squares(line);
            let touched = (above..=below)
                .any(|row| (left..=right).any(|column| dirty[row * columns + column]));
            if touched {
                for row in above..=below {
                    for column in left..=right {
                        spread(&mut dirty, columns, rows, column, row, 1);
                    }
                }
            }
            !touched
        });
        if kept.len() == before {
            break;
        }
    }
    Some((dirty, kept))
}

fn spread(dirty: &mut [bool], columns: usize, rows: usize, column: usize, row: usize, by: usize) {
    for y in row.saturating_sub(by)..=(row + by).min(rows.saturating_sub(1)) {
        for x in column.saturating_sub(by)..=(column + by).min(columns - 1) {
            dirty[y * columns + x] = true;
        }
    }
}

/// The band with every square that did not change painted black, so the
/// reader finds no text there.
fn mask(band: &[u8], width: usize, dirty: &[bool], columns: usize) -> Vec<u8> {
    let mut masked = band.to_vec();
    for (cell, _) in dirty.iter().enumerate().filter(|(_, dirty)| !**dirty) {
        let (left, above) = ((cell % columns) * CELL, (cell / columns) * CELL);
        for y in above..above + CELL {
            let start = (y * width + left) * 4;
            let end = (y * width + (left + CELL).min(width)) * 4;
            let Some(row) = masked.get_mut(start..end) else {
                break;
            };
            for pixel in row.as_chunks_mut::<4>().0 {
                pixel[..3].fill(0);
            }
        }
    }
    masked
}

/// Every line once: one read by two bands is kept from the first.
fn merge<'a>(lines: impl Iterator<Item = &'a ScoutLine>) -> Vec<ScoutLine> {
    let mut kept: Vec<ScoutLine> = Vec::new();
    for line in lines {
        if !kept.iter().any(|other| same_place(other, line)) {
            kept.push(line.clone());
        }
    }
    kept
}

fn same_place(a: &ScoutLine, b: &ScoutLine) -> bool {
    let across = (a.x + a.width).min(b.x + b.width) - a.x.max(b.x);
    let down = (a.y + a.height).min(b.y + b.height) - a.y.max(b.y);
    across > 0.0
        && down > 0.0
        && across * down >= 0.5 * (a.width * a.height).min(b.width * b.height)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(text: &str, x: f32, y: f32) -> ScoutLine {
        ScoutLine {
            text: text.to_owned(),
            x,
            y,
            width: 300.0,
            height: 30.0,
        }
    }

    #[test]
    fn bands_cover_the_frame_and_overlap_by_more_than_a_subtitle_line() {
        let spans = spans(900);
        assert_eq!(spans.first().map(|s| s.0), Some(0));
        assert_eq!(spans.last().map(|s| s.1), Some(900));
        for pair in spans.windows(2) {
            // The tallest line a scout accepts is a tenth of the screen.
            assert!(pair[0].1 - pair[1].0 >= 90, "{pair:?}");
        }
        assert_eq!(super::spans(300), vec![(0, 300)]);
    }

    fn picture(width: usize, rows: usize) -> Vec<u8> {
        vec![40u8; width * rows * 4]
    }

    fn letters(
        picture: &mut [u8],
        width: usize,
        x: std::ops::Range<usize>,
        y: std::ops::Range<usize>,
    ) {
        for row in y {
            for column in x.clone() {
                picture[(row * width + column) * 4 + 1] = 250;
            }
        }
    }

    #[test]
    fn a_band_is_the_same_until_text_appears_in_it() {
        let (width, rows) = (320usize, 64usize);
        let still = picture(width, rows);
        let mut noisy = still.clone();
        for (index, value) in noisy.iter_mut().enumerate() {
            *value += (index % 3) as u8;
        }
        let mut lettered = still.clone();
        letters(&mut lettered, width, 100..220, 20..40);
        let band = Band {
            look: look(&still, width),
            lines: Vec::new(),
        };
        let columns = width.div_ceil(CELL);
        assert!(dirty(&band, &look(&noisy, width), columns, 0.0).is_none());
        assert!(dirty(&band, &look(&lettered, width), columns, 0.0).is_some());
        let never_read = Band::default();
        let (all, kept) = dirty(&never_read, &band.look, columns, 0.0).unwrap();
        assert!(all.iter().all(|dirty| *dirty) && kept.is_empty());
    }

    #[test]
    fn only_what_changed_is_read_again_and_no_line_is_read_in_pieces() {
        let (width, rows) = (640usize, 64usize);
        let before = picture(width, rows);
        let band = Band {
            look: look(&before, width),
            lines: vec![
                ScoutLine {
                    text: "File Edit View".into(),
                    x: 16.0,
                    y: 116.0,
                    width: 150.0,
                    height: 20.0,
                },
                ScoutLine {
                    text: "We still have time".into(),
                    x: 300.0,
                    y: 120.0,
                    width: 200.0,
                    height: 24.0,
                },
            ],
        };
        // New text appears over the right half of the second line only.
        let mut now = before.clone();
        letters(&mut now, width, 420..500, 24..40);
        let columns = width.div_ceil(CELL);
        let (dirty, kept) = dirty(&band, &look(&now, width), columns, 100.0).unwrap();
        assert_eq!(kept.len(), 1, "the menu did not change");
        assert_eq!(kept[0].text, "File Edit View");
        // The whole second line is read again, from its first square to its last.
        let row = 1;
        assert!((300 / CELL..=500 / CELL).all(|column| dirty[row * columns + column]));
        assert!(
            !dirty[row * columns + 2],
            "the menu's squares are left alone"
        );
        let masked = mask(&now, width, &dirty, columns);
        assert_eq!(
            masked[(30 * width + 460) * 4 + 1],
            250,
            "what changed is kept"
        );
        assert_eq!(
            masked[(30 * width + 40) * 4 + 1],
            0,
            "what did not is blank"
        );
    }

    #[test]
    fn a_line_read_by_two_bands_is_kept_once() {
        let lines = [
            line("We still have time", 400.0, 250.0),
            line("We still have time", 401.0, 251.0),
            line("Narrator", 400.0, 60.0),
        ];
        let merged = merge(lines.iter());
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].text, "We still have time");
    }
}
