use super::tests::{admit, finish, observe};
use super::*;

const SHOWN: LineOutcome = LineOutcome::Shown { retried: false };
const LATE: LineOutcome = LineOutcome::Missed(Missed::Timeout);

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn queue() -> SubtitleQueue<String> {
    SubtitleQueue::new(ms(125))
}

/// One attempt, ended and presented as the workers do it.
fn attempt(queue: &mut SubtitleQueue<String>, outcome: LineOutcome, now: Instant) -> u64 {
    let job = queue.next_job(now).expect("a line waits");
    if matches!(outcome, LineOutcome::Shown { .. }) {
        finish(queue, &job, now);
    } else {
        let failed = Completion {
            result: String::new(),
            text: String::new(),
            presentation: Presentation::Preserve,
            retryable: true,
        };
        assert!(queue.complete(&job, failed, now));
    }
    assert!(matches!(
        queue.next_display(now),
        Some(Display::Show { .. })
    ));
    queue.line_ended(job.cue_id, outcome);
    job.cue_id
}

/// The line leaves the screen.
fn blank(queue: &mut SubtitleQueue<String>, from: Instant) {
    for step in 0..6 {
        observe(queue, "", from + ms(step * 125), 900 + step);
    }
}

#[test]
fn a_line_counts_once_when_it_has_left_the_screen() {
    let start = Instant::now();
    let mut queue = queue();
    admit(&mut queue, "Where are you?", start, 1);
    attempt(&mut queue, SHOWN, start + ms(300));
    for step in 0..8 {
        observe(
            &mut queue,
            "Where are you?",
            start + ms(400 + step * 125),
            10 + step,
        );
    }
    assert_eq!(queue.take_lines(), None);
    blank(&mut queue, start + ms(1500));
    let counted = LineCounts {
        total: 1,
        ..Default::default()
    };
    assert_eq!(queue.take_lines(), Some(counted));
    assert_eq!(queue.take_lines(), None);
    queue.reset();
    assert_eq!(queue.take_lines(), None);
}

#[test]
fn every_reason_is_counted_apart_and_by_the_last_attempt() {
    for reason in [Missed::Timeout, Missed::Failed, Missed::NotReady] {
        let start = Instant::now();
        let mut queue = queue();
        let text = "Wait for me!";
        admit(&mut queue, text, start, 1);
        attempt(&mut queue, LATE, start + ms(200));
        assert!(observe(&mut queue, text, start + ms(2800), 5).is_some());
        attempt(&mut queue, LineOutcome::Missed(reason), start + ms(2900));
        blank(&mut queue, start + ms(3000));
        let one = |is: Missed| u32::from(is == reason);
        assert_eq!(
            queue.take_lines(),
            Some(LineCounts {
                total: 1,
                timeout: one(Missed::Timeout),
                failed: one(Missed::Failed),
                not_ready: one(Missed::NotReady),
                ..Default::default()
            })
        );
    }
}

#[test]
fn a_retry_that_works_recovers_the_line_without_counting_it_again() {
    let start = Instant::now();
    let mut queue = queue();
    let text = "Hold the door";
    let id = admit(&mut queue, text, start, 1);
    attempt(&mut queue, LATE, start + ms(200));
    assert_eq!(observe(&mut queue, text, start + ms(2800), 5), Some(id));
    assert_eq!(attempt(&mut queue, SHOWN, start + ms(2900)), id);
    blank(&mut queue, start + ms(3500));
    let recovered = LineCounts {
        total: 1,
        recovered: 1,
        ..Default::default()
    };
    assert_eq!(queue.take_lines(), Some(recovered));

    // A retry inside the one request counts the same.
    admit(&mut queue, "Too late", start + ms(6000), 20);
    let retried = LineOutcome::Shown { retried: true };
    attempt(&mut queue, retried, start + ms(9000));
    blank(&mut queue, start + ms(9500));
    assert_eq!(queue.take_lines(), Some(recovered));
}

#[test]
fn a_line_that_left_while_its_retry_waits_is_decided_by_that_retry() {
    let start = Instant::now();
    let mut queue = queue();
    let text = "Stay close";
    admit(&mut queue, text, start, 1);
    attempt(&mut queue, LATE, start + ms(200));
    observe(&mut queue, text, start + ms(2800), 5);
    blank(&mut queue, start + ms(2900));
    assert_eq!(queue.take_lines(), None);
    attempt(&mut queue, SHOWN, start + ms(4000));
    assert_eq!(queue.take_lines().unwrap().recovered, 1);
}

#[test]
fn lines_skipped_by_a_stall_are_missed_because_translation_fell_behind() {
    let start = Instant::now();
    let mut queue = queue();
    for i in 0..10 {
        admit(&mut queue, &format!("Cue {i}"), start + ms(i * 800), i * 10);
    }
    // The first is still with the engine when the queue gives up on it.
    queue.next_job(start + ms(7900)).unwrap();
    let job = queue.next_job(start + Duration::from_secs(16));
    let skipped = LineCounts {
        total: 9,
        behind: 9,
        ..Default::default()
    };
    assert_eq!(queue.take_lines(), Some(skipped));
    // The line on screen goes on and is shown.
    assert_eq!(job.unwrap().frame.text, "Cue 9");
}

#[test]
fn a_stop_or_a_moved_area_cancels_waiting_lines_but_keeps_what_was_decided() {
    let start = Instant::now();
    let mut queue = queue();
    admit(&mut queue, "First", start, 1);
    attempt(&mut queue, LATE, start + ms(200));
    // Still on screen, and its retry would come later.
    assert_eq!(queue.take_lines(), None);
    queue.reset();
    assert_eq!(queue.take_lines().unwrap().timeout, 1);

    admit(&mut queue, "Second", start + ms(1000), 10);
    admit(&mut queue, "Third", start + ms(2000), 20);
    queue.next_job(start + ms(2200)).unwrap();
    queue.reset();
    assert_eq!(queue.take_lines(), None);
}

#[test]
fn a_partial_line_counts_only_as_the_full_line_that_replaced_it() {
    for partial_shown in [false, true] {
        let start = Instant::now();
        let mut queue = queue();
        admit(&mut queue, "Wait", start, 1);
        if partial_shown {
            attempt(&mut queue, SHOWN, start + ms(200));
        }
        admit(&mut queue, "Wait for me", start + ms(500), 5);
        attempt(&mut queue, LATE, start + ms(700));
        blank(&mut queue, start + ms(800));
        assert_eq!(
            queue.take_lines(),
            Some(LineCounts {
                total: 1,
                timeout: 1,
                ..Default::default()
            }),
            "{partial_shown}"
        );
    }
}
