use super::tests::{admit, finish, observe, shown};
use super::*;

const LINE: &str = "However, isn't he a hero from an era where the mystics thinned out?";

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// Read `lines` one after another, 125 ms apart, and list the cues they made.
fn replay(lines: &[&str]) -> Vec<String> {
    let start = Instant::now();
    let mut queue = SubtitleQueue::<String>::new(ms(125));
    let mut cues = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if observe(&mut queue, line, start + ms(i as u64 * 125), i as u64 + 1).is_some() {
            cues.push(line.to_string());
        }
    }
    cues
}

#[test]
fn spacing_and_punctuation_alone_never_translate_a_line_twice() {
    for (first, reread) in [
        (
            "I don't know where they went.",
            "I don't knowwhere they went.",
        ),
        (
            "I don't knowwhere they went.",
            "I don't know where they went.",
        ),
        (
            "Leave it there, then come back.",
            "Leave it there then come back",
        ),
        ("“Leave it there,” she said.", "Leave it there, she said."),
        ("The bus leaves at 10 am.", "The bus leaves at 10am."),
        ("그 사람은 지금 어디에 있어?", "그사람은 지금 어디에있어?"),
        (
            "明日の朝十時に、駅で会いましょう。",
            "明日の朝十時に 駅で会いましょう",
        ),
        ("你们几个先走，我马上来。", "你们几个先走 我马上来"),
        ("好，走吧。", "好！走吧"),
    ] {
        let cues = replay(&[first, first, reread, reread, first, first, reread, reread]);
        assert_eq!(cues, [first], "{reread}");
    }
}

#[test]
fn digits_signs_and_letters_still_tell_lines_apart() {
    for (first, second) in [
        ("Room 1 2", "Room 12"),
        ("It costs 1.25", "It costs 125"),
        ("It costs 5", "It costs .5"),
        ("Meet at 5:30", "Meet at 530"),
        ("It is 5 degrees", "It is -5 degrees"),
        ("I can go.", "I can't go."),
        ("No, more!", "No more!"),
        ("Don't. Stop.", "Don't stop."),
        ("No es él.", "No, es él."),
        ("不是他。", "不，是他。"),
        ("不可以。", "不，可以。"),
        ("We're here.", "Were here."),
        ("She hears the train.", "She hears the rain."),
        ("我知道他不会来。", "我知道他会来。"),
        ("はい。", "はいはい。"),
        ("그 사람 갔어.", "그 사람 왔어."),
    ] {
        assert_eq!(replay(&[first, first, second, second]), [first, second]);
    }
}

#[test]
fn a_shorter_line_or_a_one_word_answer_replaces_the_last_one_at_once() {
    for (first, second) in [
        ("You did what?", "What?"),
        ("Stop! Stop!", "Stop!"),
        ("Do you want to go?", "No."),
        ("你要去吗？", "去。"),
        ("行くの？", "行く。"),
        ("같이 갈래?", "응."),
    ] {
        assert_eq!(replay(&[first, first, second, second]), [first, second]);
    }
}

#[test]
fn a_briefly_garbled_reading_does_not_replace_the_clean_line() {
    for noisy in [
        "bf//dzz:: However, isn't he a hero from an era where the mystics thinned out?",
        "However, isn't he a hero from an era @here.the.myslicsJthinned'.out",
        "Howev€r, isn't he a hero from an era where the my•tics thinned out?",
        "- However, isn't he a hero from an era wh€re the mystics thinned out",
    ] {
        let cues = replay(&[LINE, LINE, noisy, noisy, noisy, LINE, LINE]);
        assert_eq!(cues, [LINE], "{noisy}");
    }
}

#[test]
fn garbled_readings_that_go_on_are_a_new_line_even_when_they_flicker() {
    let first = "I can understand everything here";
    let steady = "I can't•understand•everything here";
    let other = "I can't•understand•everything h•re";
    for (a, b) in [(steady, steady), (steady, other)] {
        let mut lines = vec![first; 2];
        lines.extend([a, a, b, b, a, a, b, b]);
        assert_eq!(replay(&lines), [first], "still settling after 875 ms");
        lines.extend([a, a]);
        let cues = replay(&lines);
        assert_eq!((cues.len(), cues[0].as_str()), (2, first));
    }
}

#[test]
fn a_garbled_reading_with_a_new_word_is_a_new_line_at_once() {
    for (first, second) in [
        ("I need a doctor", "I need a d•ctor right now"),
        ("No", "No pr•blem"),
        ("Where is the captain?", "Where is the c•ptain's daughter?"),
        ("The red team is here", "The R&D team is here"),
        ("Is it he or she?", "Is it he/she?"),
        ("What the hell?", "What the f**k?"),
        ("Where's my car?", "Where's my f***ing car?"),
        ("You can go home now.", "You can•t go home now."),
        ("She said yes", "He sa•d yes"),
        ("Room 215 is here.", "R••m 15 is here."),
        ("Will you go with her?", "|'ll go with her."),
        ("We meet on Monday morning.", "We meet on Fr•day morning."),
        ("I like this place a lot.", "I d•n't like this place a lot."),
        ("I can wait here for you.", "I can wait here for you t•day."),
        (
            "He is not coming back here tonight.",
            "He is coming b•ck here tonight.",
        ),
        (
            "I can stay for dinner tonight.",
            "I c@n't stay for dinner tonight.",
        ),
    ] {
        assert_eq!(replay(&[first, first, second, second]), [first, second]);
    }
}

#[test]
fn an_unreadable_reading_does_not_clear_the_line_on_screen() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(ms(125));
    let line = "where the Mystics have relatively thinned out?";
    let noisy = "Wh€reythe MFtiÄhave relatively;thinnedput?";
    admit(&mut queue, line, start, 1);
    let job = queue.next_job(start + ms(150)).unwrap();
    finish(&mut queue, &job, start + ms(200));
    shown(&mut queue, start + ms(200));
    for i in 0..6 {
        let at = start + ms(250 + i * 125);
        let mut frame = job.frame.clone();
        (frame.text, frame.started) = (noisy.into(), at);
        assert!(queue.observe(frame, false, at).is_none());
        assert!(queue.next_display(at).is_none());
    }
    observe(&mut queue, line, start + ms(1_000), 20);
    assert!(queue.next_display(start + ms(9_000)).is_none());
}

#[test]
fn a_retry_translates_the_reading_that_was_accepted() {
    let start = Instant::now();
    let mut queue = SubtitleQueue::new(ms(125));
    admit(&mut queue, "Where were they staying?", start, 1);
    let job = queue.next_job(start + ms(150)).unwrap();
    let failed = Completion {
        result: String::new(),
        text: String::new(),
        presentation: Presentation::Preserve,
        retryable: true,
    };
    assert!(queue.complete(&job, failed, start + ms(200)));
    queue.next_display(start + ms(200));
    assert!(observe(&mut queue, "Wherewere theystaying", start + ms(2_700), 9).is_some());
    let retry = queue.next_job(start + ms(2_700)).unwrap();
    assert_eq!(retry.frame.text, "Where were they staying?");
}
