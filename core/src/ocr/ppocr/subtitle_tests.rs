use super::*;

fn strokes(image: &mut Bgr, x: usize, y: usize, value: u8) {
    colour(image, x, y, [value; 3]);
}

fn colour(image: &mut Bgr, x: usize, y: usize, value: [u8; 3]) {
    for column in (x..x + 12).step_by(3) {
        for row in y..y + 9 {
            if row != y + 4 {
                let at = 3 * (row * image.width + column);
                image.data[at..at + 3].copy_from_slice(&value);
            }
        }
    }
}

fn held() -> Detection {
    let mut image = Bgr {
        width: 64,
        height: 48,
        data: vec![60; 64 * 48 * 3],
    };
    strokes(&mut image, 18, 34, 255);
    Detection {
        area: 1,
        reuses: 0,
        started: Instant::now(),
        image,
        boxes: vec![TextBox {
            x0: 16,
            y0: 32,
            x1: 32,
            y1: 46,
            confidence: 0.9,
        }],
    }
}

#[test]
fn new_strokes_above_or_beside_an_unchanged_line_force_detection() {
    let d = held();
    for (x, y) in [(18, 2), (50, 34)] {
        for ink in [255, 100] {
            let mut frame = d.image.clone();
            strokes(&mut frame, x, y, ink);
            assert!(!d.matches(&frame, d.started));
        }
    }
}

#[test]
fn coloured_strokes_as_bright_as_the_scene_force_detection() {
    let d = held();
    for ink in [[0, 0, 255], [240, 0, 0], [0, 120, 0]] {
        let mut frame = d.image.clone();
        colour(&mut frame, 18, 2, ink);
        assert!(!d.matches(&frame, d.started), "{ink:?}");
    }
}

#[test]
fn a_change_inside_the_box_or_a_fade_in_either_direction_forces_detection() {
    let mut d = held();
    let mut frame = d.image.clone();
    strokes(&mut frame, 19, 34, 255);
    assert!(!d.matches(&frame, d.started));
    for ink in [60, 128, 210] {
        let mut faded = d.image.clone();
        strokes(&mut faded, 18, 34, ink);
        assert!(!d.matches(&faded, d.started));
        std::mem::swap(&mut d.image, &mut faded);
        assert!(!d.matches(&faded, d.started));
        std::mem::swap(&mut d.image, &mut faded);
    }
}

#[test]
fn background_motion_cannot_extend_the_refresh_or_survive_a_resize() {
    let mut d = held();
    let mut frame = d.image.clone();
    frame.data[..64 * 3 * 8].fill(110);
    let almost = d.started + REFRESH - Duration::from_millis(1);
    assert!(d.matches(&frame, almost));
    assert!(!d.matches(&frame, d.started + REFRESH));
    d.reuses = MAX_REUSES;
    assert!(!d.matches(&frame, almost));
    d.reuses = 0;
    std::mem::swap(&mut frame.width, &mut frame.height);
    assert!(!d.matches(&frame, almost));
}
