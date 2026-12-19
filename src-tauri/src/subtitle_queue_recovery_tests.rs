use super::tests::{admit, finish, observe, shown};
use super::*;

#[test]
fn ordinary_backlog_is_retained_and_only_severe_stalls_skip_with_a_count() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(Duration::from_millis(125));
    for i in 0..10 {
        admit(
            &mut queue,
            &format!("Cue {i}"),
            start + Duration::from_millis(i * 800),
            i * 10,
        );
    }
    assert_eq!(
        (queue.stats(start).depth, queue.stats(start).skipped),
        (10, 0)
    );
    queue.recover_if_stalled(start + Duration::from_secs(16));
    assert_eq!(
        (queue.stats(start).depth, queue.stats(start).skipped),
        (1, 9)
    );
    let job = queue.next_job(start + Duration::from_secs(16)).unwrap();
    assert_eq!(job.frame.text, "Cue 9");
}

#[test]
fn the_depth_bound_recovers_to_the_current_cue_and_invalidates_old_completion() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(Duration::from_millis(125));
    admit(&mut queue, "First", start, 1);
    let old = queue.next_job(start + Duration::from_millis(150)).unwrap();
    for i in 1..32 {
        admit(
            &mut queue,
            &format!("Cue {i}"),
            start + Duration::from_millis(i * 250),
            i * 2 + 1,
        );
    }
    assert_eq!(
        (queue.stats(start).depth, queue.stats(start).skipped),
        (1, 31)
    );
    assert!(!queue.complete(
        &old,
        Completion {
            result: "old".into(),
            text: "old".into(),
            presentation: Presentation::Translated,
            retryable: false
        },
        start
    ));
    assert_eq!(
        queue
            .next_job(start + Duration::from_secs(9))
            .unwrap()
            .frame
            .text,
        "Cue 31"
    );
}

#[test]
fn a_severely_expired_queue_cannot_restore_a_cue_that_is_no_longer_on_screen() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::<String>::new(Duration::from_millis(125));
    admit(&mut queue, "Gone", start, 1);
    for ms in [500, 750, 1000] {
        observe(&mut queue, "", start + Duration::from_millis(ms), ms);
    }
    queue.recover_if_stalled(start + Duration::from_secs(16));
    assert!(queue.next_job(start + Duration::from_secs(16)).is_none());
    assert_eq!(
        (queue.stats(start).depth, queue.stats(start).skipped),
        (0, 1)
    );
}

#[test]
fn a_paused_line_stays_visible_while_its_successor_is_translating() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(Duration::from_millis(125));
    admit(&mut queue, "Wait here.", start, 1);
    let old = queue.next_job(start + Duration::from_millis(200)).unwrap();
    finish(&mut queue, &old, start + Duration::from_millis(500));
    shown(&mut queue, start + Duration::from_millis(500));
    observe(
        &mut queue,
        "Wait here.",
        start + Duration::from_secs(29),
        290,
    );
    admit(
        &mut queue,
        "Come inside.",
        start + Duration::from_secs(30),
        300,
    );
    assert!(queue
        .next_display(start + Duration::from_millis(30200))
        .is_none());
    let next = queue
        .next_job(start + Duration::from_millis(30200))
        .unwrap();
    finish(&mut queue, &next, start + Duration::from_millis(30800));
    assert_eq!(
        shown(&mut queue, start + Duration::from_millis(30800)).1,
        "Come inside."
    );
}

#[test]
fn one_late_ocr_glitch_cannot_retranslate_a_paused_line() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::<String>::new(Duration::from_millis(125));
    admit(&mut queue, "Wait here.", start, 1);
    observe(
        &mut queue,
        "Wait here.",
        start + Duration::from_secs(30),
        300,
    );
    observe(
        &mut queue,
        "Wait hert.",
        start + Duration::from_secs(31),
        310,
    );
    observe(
        &mut queue,
        "Wait here.",
        start + Duration::from_millis(31125),
        311,
    );
    observe(
        &mut queue,
        "Wait here.",
        start + Duration::from_millis(31250),
        312,
    );
    assert_eq!(queue.stats(start).enqueued, 1);
}

#[test]
fn flickering_speaker_dashes_do_not_drop_a_short_exchange() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(Duration::from_millis(263));
    let reads = [
        "- Don't worry about that. - Don't worry about that? A",
        "Don't worry about that. Don't worry about that? A",
        "Don't worry about that. - Don't worry about that? A",
        "- Don't worry about that. - Don't worry about that? A",
        "- Don't worry about that. - Don't worry about that?",
    ];
    for (i, text) in reads.into_iter().enumerate() {
        let now = start + Duration::from_millis(263 * i as u64);
        assert_eq!(
            observe(&mut queue, text, now, i as u64 + 1),
            (i == 1).then_some(1)
        );
    }
    let job = queue.next_job(start + Duration::from_secs(2)).unwrap();
    assert_eq!(job.frame.text, reads[1]);
}

#[test]
fn standalone_minus_and_word_changes_still_make_distinct_cues() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(Duration::from_millis(125));
    for (i, text) in [
        "- 5",
        "5",
        "x - y",
        "x y",
        "Wait. Don't go.",
        "Wait. Do go.",
    ]
    .into_iter()
    .enumerate()
    {
        assert_eq!(
            admit(
                &mut queue,
                text,
                start + Duration::from_millis(i as u64 * 800),
                i as u64 * 10
            ),
            i as u64 + 1
        );
    }
}

#[test]
fn an_unshown_area_keeps_back_its_newest_recent_line_and_shows_it_first() {
    let start = Instant::now();
    let ms = Duration::from_millis;
    let mut queue = SubtitleQueue::new(ms(125));
    admit(&mut queue, "First", start, 1);
    let first = queue.next_job(start + ms(200)).unwrap();
    finish(&mut queue, &first, start + ms(600));
    queue.keep_back(start + ms(700));
    // The next line is still being translated: the first one stays.
    admit(&mut queue, "Second", start + ms(2_000), 10);
    let second = queue.next_job(start + ms(2_200)).unwrap();
    queue.keep_back(start + ms(2_300));
    // The area is shown now. The line that led up to this one comes first
    // and keeps its reading time.
    assert_eq!(shown(&mut queue, start + ms(2_400)), (1, "First".into()));
    finish(&mut queue, &second, start + ms(2_600));
    assert!(queue.next_display(start + ms(2_700)).is_none());
    assert_eq!(shown(&mut queue, start + ms(4_000)), (2, "Second".into()));

    // Two finished lines: only the newer is worth keeping. Left long enough,
    // neither is.
    let mut queue = SubtitleQueue::new(ms(125));
    admit(&mut queue, "First", start, 1);
    let first = queue.next_job(start + ms(200)).unwrap();
    finish(&mut queue, &first, start + ms(600));
    admit(&mut queue, "Second", start + ms(2_000), 10);
    let second = queue.next_job(start + ms(2_200)).unwrap();
    finish(&mut queue, &second, start + ms(2_600));
    queue.keep_back(start + ms(2_700));
    assert_eq!(queue.stats(start + ms(2_700)).depth, 1);
    queue.keep_back(start + Duration::from_secs(9));
    assert_eq!(queue.stats(start + Duration::from_secs(9)).depth, 0);
}
