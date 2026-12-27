use super::*;

const BOTTOM: CaptureRegion = CaptureRegion {
    x: 300,
    y: 900,
    width: 1300,
    height: 100,
};
const HIGHER: CaptureRegion = CaptureRegion {
    x: 400,
    y: 640,
    width: 1000,
    height: 80,
};

fn lost(region: CaptureRegion) -> Option<Lost> {
    Some(Lost {
        id: 1,
        region,
        read: true,
    })
}

fn at(region: CaptureRegion, text: &str) -> Vec<Candidate> {
    vec![Candidate {
        track: 7,
        region,
        lively: true,
        settled: false,
        subtitle_like: true,
        text: text.into(),
    }]
}

struct Search {
    seek: Seek,
    motion: Motion,
    areas: AreaSet,
    now: Instant,
}

impl Search {
    fn begin(playing: bool) -> Self {
        let mut now = Instant::now();
        let mut motion = Motion::default();
        for look in 0..8u8 {
            now += Duration::from_secs(2);
            let shade = if playing { look * 30 } else { 9 };
            motion.look(&vec![shade; 320 * 180 * 4], (320, 180), |_, _| false, now);
        }
        assert_eq!(motion.playing(now).is_some(), playing);
        let mut search = Self {
            seek: Seek::default(),
            motion,
            areas: AreaSet::default(),
            now,
        };
        search.follow(lost(BOTTOM));
        search
    }

    fn follow(&mut self, lost: Option<Lost>) {
        self.seek.follow(lost, &self.motion, self.now);
    }

    fn reads(&mut self, region: CaptureRegion, lines: &[&str]) -> Option<AreaSuggestion> {
        lines
            .iter()
            .find_map(|line| self.seek.consider(&at(region, line), &self.areas, self.now))
    }
}

const TALK: [&str; 3] = [
    "Where did you put the tickets?",
    "I told you, on the table.",
    "They are not there anymore.",
];

fn offer(region: CaptureRegion) -> Option<AreaSuggestion> {
    Some(AreaSuggestion::MovedArea {
        id: 1,
        region,
        read: true,
    })
}

#[test]
fn a_paused_film_is_not_searched() {
    let paused = Search::begin(false);
    assert!(paused.seek.wants_motion());
    assert_eq!(paused.seek.watch(paused.now), None);
}

#[test]
fn a_playing_film_is_searched_eagerly_and_then_rarely() {
    let playing = Search::begin(true);
    assert_eq!(playing.seek.watch(playing.now), Some(Watch::Looking));
    assert_eq!(
        playing.seek.watch(playing.now + EAGER_FOR),
        Some(Watch::Following)
    );
}

#[test]
fn an_area_that_reads_is_never_searched_for() {
    let mut search = Search::begin(true);
    search.follow(None);
    assert!(!search.seek.wants_motion());
    assert_eq!(search.seek.watch(search.now), None);
    assert_eq!(search.reads(HIGHER, &TALK), None);
}

#[test]
fn the_new_place_is_offered_after_three_different_lines_and_once() {
    let mut search = Search::begin(true);
    // A sign stays, however often it is read.
    assert_eq!(search.reads(HIGHER, &["NO PARKING"; 6]), None);
    assert_eq!(search.reads(HIGHER, &TALK[..1]), None);
    assert_eq!(search.reads(HIGHER, &TALK[1..]), offer(HIGHER));
    assert!(!search.seek.wants_motion());
    assert_eq!(search.seek.watch(search.now), None);
    assert_eq!(search.reads(HIGHER, &TALK), None);
    // The offer stands until there is nothing to look for any more.
    assert!(search.seek.asked());
    search.follow(None);
    assert!(!search.seek.asked());
}

#[test]
fn a_place_without_an_answer_is_offered_again_but_not_for_ever() {
    let mut search = Search::begin(true);
    for _ in 0..OFFERS {
        assert_eq!(search.reads(HIGHER, &TALK), offer(HIGHER));
        // The area read a line, which took the offer away, and went quiet.
        search.follow(None);
        search.follow(lost(BOTTOM));
    }
    assert_eq!(search.reads(HIGHER, &TALK), None);
    let top = CaptureRegion::new(400, 40, 1000, 80);
    assert_eq!(search.reads(top, &TALK), offer(top));
    search.follow(None);
    search.follow(lost(top));
    assert_eq!(search.reads(HIGHER, &TALK), offer(HIGHER));
}

#[test]
fn a_place_the_user_refused_is_not_offered_again() {
    let mut search = Search::begin(true);
    assert_eq!(search.reads(HIGHER, &TALK), offer(HIGHER));
    search.areas.ignore_spot(HIGHER, search.now);
    search.follow(None);
    search.follow(lost(BOTTOM));
    assert_eq!(search.reads(HIGHER, &TALK), None);
}

#[test]
fn lines_inside_the_area_or_at_a_refused_spot_are_not_offered() {
    let mut search = Search::begin(true);
    let inside = CaptureRegion::new(500, 920, 700, 60);
    assert_eq!(search.reads(inside, &TALK), None);
    search.areas.ignore_spot(HIGHER, search.now);
    assert_eq!(search.reads(HIGHER, &TALK), None);
}

#[test]
fn text_that_is_not_set_as_subtitles_is_not_offered() {
    let mut search = Search::begin(true);
    for line in TALK {
        let mut list = at(HIGHER, line);
        list[0].subtitle_like = false;
        assert_eq!(search.seek.consider(&list, &search.areas, search.now), None);
    }
}
