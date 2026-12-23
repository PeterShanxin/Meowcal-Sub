use super::*;

#[test]
fn alternating_spaces_in_a_negation_confirm_without_reusing_the_affirmative() {
    for (a, b) in [
        ("I can't go.", "Ican't go."),
        ("Ican't go.", "I can’t go."),
        ("Youcan't go.", "You can't go."),
        ("HECAN'T GO.", "He can't go."),
        ("She can't go.", "Shecan't go."),
        ("It can't go.", "Itcan't go."),
        ("We can't go.", "Wecan't go."),
        ("They can't go.", "Theycan't go."),
    ] {
        let start = Instant::now();
        let mut q = SubtitleQueue::<String>::new(Duration::from_millis(250));
        admit(&mut q, "Ican go.", start, 1);
        let first = q.next_job(start + Duration::from_millis(240)).unwrap();
        finish(&mut q, &first, start + Duration::from_millis(300));
        let mut admitted = Vec::new();
        for (at, capture, text, eligible) in [
            (1112, 6, a, false),
            (1251, 7, b, true),
            (1510, 8, a, true),
            (1768, 9, b, true),
        ] {
            let now = start + Duration::from_millis(at);
            if q.observe(frame(text, now, capture), eligible, now)
                .is_some()
            {
                admitted.push(capture);
            }
        }
        assert_eq!(admitted, [7]);
        let job = q.next_job(start + Duration::from_millis(1800)).unwrap();
        assert_eq!(job.frame.text, b);
        assert_eq!(job.frame.token.capture_id, 6);
    }
}

#[test]
fn negation_confirmation_still_requires_two_matching_reads_in_the_same_area() {
    for (a, b) in [
        ("I can go.", "Ican't go."),
        ("Ican't go.", "I can go."),
        ("Icant go.", "I can't go."),
        ("I can't go.", "I can't stay."),
        ("I can't go.", "You can't go."),
        ("I can't go.", "I can't not go."),
        ("I can not go.", "I cannot go."),
        ("I can't go 12.", "I can't go 1 2."),
        ("I can't pay 1.25.", "I can't pay 125."),
        ("I can't go now here.", "Ican't go nowhere."),
        ("I can't go.", "Ican'tgo."),
        ("They can't go.", "Theycan’t go 2."),
        ("We can't go.", "Wecan't go! Now."),
        ("On ne sait pas.", "On nesait pas."),
        ("수 있다", "수있다"),
        ("Sam can't go.", "Samcan't go."),
        ("Why I can't go.", "Why Ican't go."),
        ("I can go.", "Ican go."),
        ("now here", "nowhere"),
        ("I can't go.", "I can't go 2."),
    ] {
        let t = Instant::now();
        let mut q = SubtitleQueue::<String>::new(Duration::from_millis(250));
        assert_eq!(observe(&mut q, a, t, 1), None);
        assert_eq!(observe(&mut q, b, t + Duration::from_millis(125), 2), None);
    }
    let mut q = SubtitleQueue::<String>::new(Duration::from_millis(250));
    let t = Instant::now();
    observe(&mut q, "Ican't go.", t, 1);
    q.reset();
    assert_eq!(
        observe(&mut q, "I can't go.", t + Duration::from_millis(130), 2),
        None
    );
    assert!(observe(&mut q, "I can't go.", t + Duration::from_millis(260), 3).is_some());
}
