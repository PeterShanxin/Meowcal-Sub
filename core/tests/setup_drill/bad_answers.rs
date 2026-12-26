//! A source answers, but not with the requested file.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn a_source_that_cannot_resume_starts_over() {
    for (label, reply) in [
        ("offset", Reply::WrongOffset),
        ("refuse-range", Reply::RefuseRange),
    ] {
        let drill = Drill::new(label, &[reply], &[Reply::Status(404)]);
        drill.put(&drill.primary_partial(), &drill.model()[..100_000]);
        drill.install().installed();
    }
}

#[test]
fn a_sign_in_page_is_not_saved_as_the_model() {
    for page in [
        Reply::SignInPage { sized: true },
        Reply::SignInPage { sized: false },
        Reply::Status(511),
    ] {
        let page = &[page];
        let drill = Drill::new("sign-in", page, page);
        let saved = &drill.model()[..100_000];
        drill.put(&drill.primary_partial(), saved);
        let outcome = drill.install();
        let message = outcome.failed("ENGINE_DOWNLOAD_PAGE");
        assert!(message.contains("Model from 127.0.0.1"), "{message}");
        assert_eq!(std::fs::read(drill.primary_partial()).unwrap(), saved);

        // The person signs in to the network and presses Try again.
        drill.sources(FILE, &[Reply::Status(404)]);
        drill.install().installed();
        let ranges = drill.server.ranges(PRIMARY);
        assert_eq!(ranges, [Some("100000-".to_string())]);
    }
}

#[test]
fn any_refusal_by_the_primary_uses_the_mirror() {
    for status in [400, 401, 407, 451] {
        let drill = Drill::new("status", &[Reply::Status(status)], FILE);
        drill.install().installed();
    }
}

#[test]
fn a_redirect_that_leads_nowhere_uses_the_mirror() {
    for target in ["/primary/model.gguf", "http://redirect.invalid/model"] {
        let drill = Drill::new("redirect-away", &[Reply::Redirect(target.into())], FILE);
        drill.install().installed();
    }
}

#[test]
fn a_broken_answer_without_a_length_is_not_resumed() {
    let junk = &[Reply::UnsizedJunk];
    let drill = Drill::new("unsized", junk, junk);
    drill.install().failed("ENGINE_DOWNLOAD_STREAM");
    assert!(!drill.primary_partial().exists());
    drill.sources(FILE, FILE);
    drill.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY), [None]);
}

#[test]
fn a_long_part_without_a_declared_length_is_resumed() {
    let drill = Drill::sampled("unsized-long", FILE, &[Reply::Status(404)]);
    let cut = Reply::UnsizedCut(drill.model().len() * 3 / 4);
    drill.sources(&[cut, Reply::File], &[Reply::Status(404)]);
    drill.install().installed();
    let resumed = &drill.server.ranges(PRIMARY)[1];
    assert!(resumed.is_some());
}
