//! PP-OCR confidence policy for subtitle sessions.

use super::LineBox;
use meowcal_core::ocr::LineConfidence;

// Use recognition as the stronger signal; weak detection alone should not
// remove a short subtitle. Keep a line when the Core cannot score it.
fn low_subtitle_confidence(score: &LineConfidence) -> bool {
    let LineConfidence {
        detection,
        recognition,
    } = *score;
    (0.0..=1.0).contains(&detection)
        && (0.0..=1.0).contains(&recognition)
        && detection.powf(0.10) * recognition.powf(0.90) < 0.612
}

pub(super) fn filter_subtitle_lines(
    lines: Vec<String>,
    boxes: Vec<LineBox>,
    scores: Option<&[Option<LineConfidence>]>,
) -> (Vec<String>, Vec<LineBox>) {
    let Some(scores) =
        scores.filter(|scores| scores.len() == lines.len() && scores.len() == boxes.len())
    else {
        return (lines, boxes);
    };
    lines
        .into_iter()
        .zip(boxes)
        .zip(scores)
        .filter_map(|(pair, score)| {
            (!score.as_ref().is_some_and(low_subtitle_confidence)).then_some(pair)
        })
        .unzip()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confidence_gate_removes_only_the_low_score_and_its_box() {
        let lines = vec![
            "subtitle".to_string(),
            "noise".to_string(),
            "unscored".to_string(),
        ];
        let boxes: Vec<_> = (0..3)
            .map(|x| LineBox {
                x: x as f32,
                y: 0.0,
                width: 12.0,
                height: 12.0,
            })
            .collect();
        let high = Some(LineConfidence {
            detection: 0.57,
            recognition: 0.92,
        });
        let low = Some(LineConfidence {
            detection: 0.95,
            recognition: 0.55,
        });
        let (kept, kept_boxes) = filter_subtitle_lines(lines, boxes, Some(&[high, low, None]));
        assert_eq!(kept, ["subtitle", "unscored"]);
        assert_eq!(
            kept_boxes.iter().map(|b| b.x).collect::<Vec<_>>(),
            [0.0, 2.0]
        );
    }

    #[test]
    fn confidence_gate_is_conservative_at_the_boundary_and_with_missing_data() {
        let score = |detection, recognition| LineConfidence {
            detection,
            recognition,
        };
        assert!(low_subtitle_confidence(&score(0.611, 0.611)));
        assert!(!low_subtitle_confidence(&score(0.613, 0.613)));
        assert!(!low_subtitle_confidence(&score(0.0, f32::NAN)));
        let line = vec!["subtitle".to_string()];
        let boxes = vec![];
        let (unscored, _) = filter_subtitle_lines(line.clone(), boxes.clone(), None);
        let (mismatched, _) = filter_subtitle_lines(line, boxes, Some(&[Some(score(0.5, 0.5))]));
        assert_eq!(unscored, ["subtitle"]);
        assert_eq!(mismatched, ["subtitle"]);
    }
}
