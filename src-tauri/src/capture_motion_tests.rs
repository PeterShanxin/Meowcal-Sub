use super::*;

const SIZE: (u32, u32) = (640, 360);

/// A monitor with a film in the middle quarter of it. `at` is how far the film
/// has moved on.
fn screen(at: u32) -> Vec<u8> {
    let mut pixels = vec![40; (SIZE.0 * SIZE.1 * 4) as usize];
    paint(&mut pixels, (160, 90, 320, 180), |x, y| {
        (((x + at * 23) / 16 * 37 + y / 16 * 61) % 200) as u8
    });
    pixels
}

fn paint(pixels: &mut [u8], place: (u32, u32, u32, u32), shade: impl Fn(u32, u32) -> u8) {
    let (left, top, width, height) = place;
    for y in top..top + height {
        for x in left..left + width {
            let at = ((y * SIZE.0 + x) * 4) as usize;
            pixels[at..at + 3].fill(shade(x, y));
        }
    }
}

struct Viewer {
    motion: Motion,
    now: Instant,
}

impl Viewer {
    fn new() -> Self {
        Self {
            motion: Motion::default(),
            now: Instant::now(),
        }
    }

    fn sees(&mut self, pixels: &[u8]) {
        self.now += Duration::from_secs(2);
        self.motion.look(pixels, SIZE, |_, _| false, self.now);
    }

    fn plays(&mut self, looks: u32) -> &mut Self {
        (0..looks).for_each(|at| self.sees(&screen(at)));
        self
    }

    fn stands_still(&mut self, looks: u32) -> &mut Self {
        (0..looks).for_each(|_| self.sees(&screen(99)));
        self
    }

    fn playing(&self) -> bool {
        self.motion.playing(self.now).is_some()
    }

    fn paused(&self, since: Instant) -> u64 {
        self.motion.paused_since(since, self.now).as_secs()
    }
}

#[test]
fn a_film_in_a_window_plays_and_pauses() {
    let mut viewer = Viewer::new();
    let start = viewer.now;
    assert!(!viewer.plays(3).playing());
    assert!(viewer.plays(4).playing());
    assert_eq!(viewer.paused(start), 0);
    // The look at the frozen picture still differs from the one before it.
    assert!(!viewer.stands_still(31).playing());
    assert_eq!(viewer.paused(start), 60);
    assert!(viewer.plays(6).playing());
    let paused = viewer.paused(start);
    assert!(viewer.plays(5).playing());
    assert_eq!(viewer.paused(start), paused, "the pause is over");
}

#[test]
fn a_page_that_never_moved_is_not_a_paused_film() {
    let mut viewer = Viewer::new();
    let start = viewer.now;
    assert!(!viewer.stands_still(20).playing());
    assert_eq!(viewer.paused(start), 0);
}

#[test]
fn a_pause_does_not_excuse_what_came_up_during_it() {
    let mut viewer = Viewer::new();
    let before = viewer.now;
    viewer.plays(8).stands_still(10);
    let during = viewer.now;
    viewer.stands_still(10);
    assert!(viewer.paused(before) >= 30);
    assert_eq!(viewer.paused(during), 0);
}

#[test]
fn a_pointer_and_a_clock_do_not_make_a_film() {
    let mut viewer = Viewer::new();
    for step in 0..30 {
        let mut pixels = screen(99);
        paint(
            &mut pixels,
            (20 + step * 19, 40 + step * 9, 6, 10),
            |_, _| 250,
        );
        paint(&mut pixels, (600, 345, 30, 10), |x, _| {
            ((x + step) % 7 * 30) as u8
        });
        viewer.sees(&pixels);
        assert!(!viewer.playing());
    }
}

#[test]
fn a_players_controls_do_not_end_or_undo_a_pause() {
    let mut viewer = Viewer::new();
    let start = viewer.now;
    viewer.plays(8).stands_still(5);
    let mut controls = screen(99);
    paint(&mut controls, (160, 240, 320, 30), |_, _| 200);
    for _ in 0..3 {
        viewer.sees(&controls);
        viewer.stands_still(4);
    }
    assert!(!viewer.playing());
    assert!(viewer.paused(start) >= 36);
}

#[test]
fn another_window_in_front_is_not_a_pause() {
    let mut viewer = Viewer::new();
    let start = viewer.now;
    viewer.plays(8);
    let page = vec![230; (SIZE.0 * SIZE.1 * 4) as usize];
    (0..10).for_each(|_| viewer.sees(&page));
    assert!(!viewer.playing());
    assert_eq!(viewer.paused(start), 0);
}

#[test]
fn a_film_that_fills_the_screen_can_be_paused_too() {
    let full = |at: u32| {
        let mut pixels = screen(0);
        paint(&mut pixels, (0, 0, SIZE.0, SIZE.1), |x, y| {
            (((x + at * 23) / 16 * 37 + y / 16 * 61) % 200) as u8
        });
        pixels
    };
    let mut viewer = Viewer::new();
    let start = viewer.now;
    (0..8).for_each(|at| viewer.sees(&full(at)));
    assert!(viewer.playing());
    (0..36).for_each(|_| viewer.sees(&full(99)));
    assert!(!viewer.playing());
    assert_eq!(viewer.paused(start), 70);
    // A page that comes to the front ends the pause.
    let page = vec![230; (SIZE.0 * SIZE.1 * 4) as usize];
    (0..4).for_each(|_| viewer.sees(&page));
    let paused = viewer.paused(start);
    (0..10).for_each(|_| viewer.sees(&page));
    assert_eq!(viewer.paused(start), paused);
}

#[test]
fn subtitles_over_a_still_picture_are_left_out() {
    let mut motion = Motion::default();
    let mut now = Instant::now();
    for line in 0..12 {
        now += Duration::from_secs(2);
        let mut pixels = screen(99);
        paint(&mut pixels, (180, 230, 280, 30), |x, _| {
            ((x / 9 + line) % 2 * 250) as u8
        });
        motion.look(&pixels, SIZE, |_, y| (0.62..0.74).contains(&y), now);
    }
    assert!(motion.playing(now).is_none());
}

#[test]
fn looks_far_apart_are_not_compared() {
    let mut viewer = Viewer::new();
    assert!(viewer.plays(8).playing());
    viewer.now += Duration::from_secs(30);
    viewer.sees(&screen(3));
    assert!(!viewer.playing());
}

#[test]
fn a_black_or_covered_screen_says_nothing() {
    let mut motion = Motion::default();
    let mut now = Instant::now();
    for at in 0..10 {
        now += Duration::from_secs(2);
        motion.look(&screen(at), SIZE, |_, _| true, now);
        motion.look(&[], SIZE, |_, _| false, now);
    }
    assert!(motion.playing(now).is_none());
}
