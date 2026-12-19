//! Keep a found area to the subtitle it was found for.
//!
//! A found area is centred on its subtitle and wider than it, so a column of
//! other text can stand inside it: credits beside the dialogue, a caption in
//! the picture. Read together they would be translated as one sentence.

use crate::ocr::OcrResult;

/// Drop the lines that stand to one side of the lines on the area's centre
/// line. A line that starts where one of those starts is its second line.
/// With nothing on the centre line there is no subtitle to tell them from,
/// and everything stays.
pub(super) fn on_axis(result: OcrResult) -> OcrResult {
    let centre = result.frame_width / 2.0;
    if centre <= 0.0 || result.boxes.len() != result.lines.len() {
        return result;
    }
    let crosses = |index: usize| {
        let line = result.boxes[index];
        line.x <= centre && centre <= line.x + line.width
    };
    let belongs = |index: usize| {
        let line = result.boxes[index];
        crosses(index)
            || (0..result.boxes.len()).any(|other| {
                crosses(other) && (result.boxes[other].x - line.x).abs() <= line.height
            })
    };
    let keep: Vec<usize> = (0..result.lines.len())
        .filter(|&index| belongs(index))
        .collect();
    if keep.is_empty() || keep.len() == result.lines.len() {
        return result;
    }
    OcrResult::with_boxes(
        keep.iter()
            .map(|&index| result.lines[index].clone())
            .collect(),
        keep.iter().map(|&index| result.boxes[index]).collect(),
        result.frame_width,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ocr::LineBox;

    fn read(lines: &[(&str, f32, f32)]) -> OcrResult {
        let boxes = lines
            .iter()
            .enumerate()
            .map(|(row, (_, x, width))| LineBox {
                x: *x,
                y: 40.0 * row as f32,
                width: *width,
                height: 32.0,
            })
            .collect();
        let lines = lines.iter().map(|(text, ..)| (*text).to_owned()).collect();
        OcrResult::with_boxes(lines, boxes, 1000.0)
    }

    #[test]
    fn credits_beside_a_subtitle_are_left_out() {
        let kept = on_axis(read(&[
            ("渡辺舞", 120.0, 150.0),
            ("長澤翔子", 120.0, 180.0),
            ("找到人了吗？", 380.0, 240.0),
        ]));
        assert_eq!(kept.lines, ["找到人了吗？"]);
    }

    #[test]
    fn a_second_line_from_the_same_left_edge_stays() {
        let kept = on_axis(read(&[
            ("I never said it would be easy,", 200.0, 420.0),
            ("did I?", 205.0, 90.0),
        ]));
        assert_eq!(kept.lines.len(), 2);
    }

    #[test]
    fn text_with_nothing_on_the_centre_line_stays_as_read() {
        let kept = on_axis(read(&[("企画", 100.0, 80.0), ("工藤大丈", 100.0, 160.0)]));
        assert_eq!(kept.lines.len(), 2);
    }
}
