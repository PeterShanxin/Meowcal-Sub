//! The rectangle to read for a place the scout follows.

use super::{Track, USUAL_BAND, USUAL_WIDTH};
use crate::config::CaptureRegion;

/// The tallest line the room around a track is measured by, as a share of the
/// screen height.
const TALLEST_LINE: f32 = 0.07;

/// The rectangle to read for a track: wide enough for a longer line than the
/// ones seen so far, and tall enough for a second line.
pub(super) fn area_for(track: &Track, width: f32, height: f32) -> CaptureRegion {
    // A subtitle read together with a title behind it is no measure of the
    // room the next line needs.
    let line = track.line_height.min(TALLEST_LINE * height);
    // Until the lines here are known, leave room for a long one.
    let (centred_floor, own_floor) = if track.settled() {
        (0.18, 0.14)
    } else {
        (0.30, 0.20)
    };
    let (left, right) = if track.centred() {
        let half = (track.widest * 0.5 * 1.35)
            .max((track.right - track.left) / 2.0 + line)
            .max(centred_floor * width)
            .min(0.47 * width)
            .ceil();
        // Whole pixels on both sides keep the area centred.
        let middle = (width / 2.0).floor();
        (middle - half, middle + half)
    } else if let Some(middle) = track.own_middle() {
        let half = (track.widest * 0.5 * 1.35)
            .max((track.right - track.left) / 2.0 + line)
            .max(own_floor * width)
            .ceil();
        (middle - half, middle + half)
    } else {
        let left = track.left - line;
        let right = (track.right + 0.35 * track.widest).max(left + 0.4 * width);
        (left, right)
    };
    // A second line grows away from the nearer screen edge.
    let lower_half = (track.top + track.bottom) / 2.0 >= height / 2.0;
    let (above, below) = if lower_half {
        (1.25, 0.45)
    } else {
        (0.45, 1.25)
    };
    let top = track.top - above * line;
    let bottom = track.bottom + below * line;
    let left = left.max(0.0).floor();
    let top = top.max(0.0).floor();
    let right = right.min(width).ceil();
    let bottom = bottom.min(height).ceil();
    CaptureRegion::new(
        left as i32,
        top as i32,
        (right - left) as i32,
        (bottom - top) as i32,
    )
}

/// Whether a track sits where subtitles usually sit, at a subtitle's size.
pub(super) fn usual_place(track: &Track, width: f32, height: f32) -> bool {
    let middle = (track.top + track.bottom) / 2.0 / height;
    track.centred()
        && track.max_lines <= 3
        && USUAL_BAND.contains(&middle)
        && track.widest <= USUAL_WIDTH * width
        && track.line_height / height >= 0.02
}

/// Whether the lines of a track are set the way subtitles are: up to three at
/// a time, around one middle and on one row. A list or a caption keeps a left
/// edge instead, and credits that roll by do not keep a row.
pub(super) fn set_as_subtitles(track: &Track) -> bool {
    let spread = |place: fn(&[f32; 4]) -> f32| {
        let places = track.spans.iter().map(|(_, span)| place(span));
        places.clone().fold(f32::MIN, f32::max) - places.fold(f32::MAX, f32::min)
    };
    let line = track.line_height;
    // A second line moves the top edge or the bottom one, never both.
    let same_row = spread(|span| span[2]).min(spread(|span| span[3])) <= 0.75 * line;
    let same_middle = spread(|span| (span[0] + span[1]) / 2.0) <= line;
    track.max_lines <= 3
        && track.own_middle().is_some()
        && track.spans.len() > 1
        && same_row
        && same_middle
}
