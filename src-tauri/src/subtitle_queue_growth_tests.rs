use super::tests::{admit, finish, frame, observe, shown};
use super::*;

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn finish_as(queue: &mut SubtitleQueue<String>, job: &Job, text: &str, now: Instant) {
    assert!(queue.complete(
        job,
        Completion {
            result: job.frame.text.clone(),
            text: text.into(),
            presentation: Presentation::Translated,
            retryable: false
        },
        now
    ));
}

#[test]
fn a_repeated_scan_cannot_displace_a_new_reading_or_a_confirmed_cue() {
    let mut queue = SubtitleQueue::<String>::new(Duration::from_millis(250));
    let now = Instant::now();
    let scan = frame("Gate 17", now, 1);
    assert_eq!(queue.read(scan.clone(), CueInput::Scan, now), Some(1));
    assert_eq!(observe(&mut queue, "Gate 19", now, 1), None);
    assert_eq!(queue.read(scan.clone(), CueInput::Scan, now), None);
    let next = now + Duration::from_millis(250);
    assert_eq!(observe(&mut queue, "Gate 19", next, 2), Some(2));
    assert_eq!(queue.read(scan, CueInput::Scan, next), None);
    assert_eq!(queue.stats(next).enqueued, 2);
}

#[test]
fn the_scan_is_replaced_only_after_the_longer_line_is_confirmed() {
    let mut queue = SubtitleQueue::<String>::new(Duration::from_millis(250));
    let now = Instant::now();
    let full = "Wait for me";
    queue.read(frame("Wait", now, 1), CueInput::Scan, now);
    assert_eq!(observe(&mut queue, full, now, 1), None);
    assert_eq!(queue.stats(now).depth, 1);
    let next = now + Duration::from_millis(250);
    assert_eq!(observe(&mut queue, full, next, 2), Some(2));
    assert_eq!(queue.next_job(next).unwrap().frame.text, full);
}

#[test]
fn a_completed_line_replaces_a_queued_partial_without_translating_it() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(ms(125));
    admit(&mut queue, "我能去", start, 1);
    let full = admit(&mut queue, "我能去吗？", start + ms(600), 10);
    let job = queue.next_job(start + ms(800)).expect("full line queued");
    assert_eq!((job.cue_id, job.frame.text.as_str()), (full, "我能去吗？"));
    finish(&mut queue, &job, start + ms(1_100));
    assert_eq!(shown(&mut queue, start + ms(1_100)).0, full);
    assert_eq!(queue.stats(start + ms(1_100)).depth, 0);
}

#[test]
fn a_shown_partial_gives_way_at_once_but_an_unrelated_line_waits() {
    let long = "Wait, I can go there with you tomorrow";
    for (second, replaces) in [("我能去吗？还是不能去？", true), ("他们走了", false)]
    {
        let start = Instant::now();
        let mut queue = SubtitleQueue::new(ms(125));
        admit(&mut queue, "我能去", start, 1);
        let partial = queue.next_job(start + ms(200)).unwrap();
        finish_as(&mut queue, &partial, long, start + ms(500));
        assert_eq!(shown(&mut queue, start + ms(500)).0, 1);
        admit(&mut queue, second, start + ms(900), 10);
        let job = queue.next_job(start + ms(1_050)).unwrap();
        finish_as(&mut queue, &job, long, start + ms(1_100));
        assert_eq!(
            queue.next_display(start + ms(1_100)).is_some(),
            replaces,
            "{second}"
        );
    }
}

#[test]
fn a_partial_still_translating_is_never_shown() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(ms(125));
    admit(&mut queue, "Where are", start, 1);
    let partial = queue.next_job(start + ms(200)).unwrap();
    let full = admit(&mut queue, "Where are you going?", start + ms(700), 10);
    finish(&mut queue, &partial, start + ms(900));
    let job = queue
        .next_job(start + ms(900))
        .expect("full line after the partial");
    finish(&mut queue, &job, start + ms(1_200));
    assert_eq!(
        shown(&mut queue, start + ms(1_200)),
        (full, "Where are you going?".into())
    );
}

#[test]
fn a_late_or_reworded_line_stays_a_new_line() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::<String>::new(ms(125));
    admit(&mut queue, "I can", start, 1);
    admit(&mut queue, "I can't", start + ms(600), 10);
    admit(&mut queue, "我能去", start + ms(1_200), 20);
    admit(&mut queue, "我能去吗", start + ms(3_400), 30);
    assert_eq!(queue.stats(start + ms(3_600)).depth, 4);
}

#[test]
fn extension_keeps_latin_words_whole() {
    assert!(observation::extends("i can go", "i can"));
    assert!(observation::extends("我能去吗", "我能去"));
    assert!(observation::extends("他说：我能去", "我能去"));
    assert!(!observation::extends("i can't", "i can"));
    assert!(!observation::extends("scant", "can"));
    assert!(!observation::extends("我能去", "我能去"));
}
