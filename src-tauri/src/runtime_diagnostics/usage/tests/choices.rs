//! Who is asked whether to share, where, and what each answer changes.
use super::*;

fn answer(files: &Files, enabled: bool) {
    choose(files, &watch::channel(()).0, enabled).unwrap();
}

/// (Setup asks, Home asks). Each read is a new launch: nothing is kept in memory.
fn asks(files: &Files) -> (bool, bool) {
    let ask = |surface| status(files, true, Some(surface)).unwrap().ask;
    (ask(Surface::Setup), ask(Surface::Home))
}

fn enabled(files: &Files) -> bool {
    status(files, true, None).unwrap().enabled
}

fn sends(files: &Files, session: u64) -> Option<Value> {
    save(files, session);
    let body = files.preview(SystemTime::now()).unwrap()?;
    Some(serde_json::from_str(&body).unwrap())
}

/// A profile as an earlier version left it.
fn earlier(choice: Option<bool>) -> impl std::ops::Deref<Target = Files> {
    let files = sandbox();
    let since = choice.filter(|on| *on).map(|_| SystemTime::now());
    let ledger = serde_json::json!({
        "choice": choice, "enabledSince": since, "lastAttempt": null,
        "pending": null, "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&ledger).unwrap(),
    )
    .unwrap();
    files
}

#[test]
fn a_new_user_shares_only_after_answering_on() {
    let files = sandbox();
    assert_eq!(asks(&files), (true, true));
    assert!(!enabled(&files));
    assert!(sends(&files, 1).is_none());
    answer(&files, true);
    assert_eq!(asks(&files), (false, false));
    let status = status(&files, true, None).unwrap();
    assert!(status.enabled && status.installation_consent);
    // The session before the answer stays out.
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    assert_eq!(sends(&files, 2).unwrap()["schema"], 5);
}

#[test]
fn closing_setup_without_an_answer_leaves_the_question_to_home_once() {
    for choice_recorded in [false, true] {
        let files = if choice_recorded {
            earlier(None)
        } else {
            earlier(Some(false))
        };
        assert_eq!(asks(&files), (choice_recorded, true));
        // Reading the status again does not use the invitation up.
        assert_eq!(asks(&files), (choice_recorded, true));
        assert!(invitation_shown(&files).unwrap());
        assert!(!invitation_shown(&files).unwrap());
        assert_eq!(asks(&files), (false, false));
        assert!(!enabled(&files));
        assert!(sends(&files, 1).is_none());
        // The invitation on screen can still be accepted.
        answer(&files, true);
        assert!(sends(&files, 2).is_some());
        answer(&files, false);
        assert_eq!(asks(&files), (false, false));
    }
}

#[test]
fn answering_off_in_this_version_is_final() {
    let files = sandbox();
    answer(&files, false);
    assert_eq!(asks(&files), (false, false));
    assert!(!invitation_shown(&files).unwrap());
    assert!(!enabled(&files));
    assert!(sends(&files, 1).is_none());
}

#[test]
fn sharing_from_an_earlier_version_keeps_its_scope_until_a_new_answer() {
    let files = earlier(Some(true));
    assert_eq!(asks(&files), (false, false));
    assert!(!invitation_shown(&files).unwrap());
    let before = status(&files, true, None).unwrap();
    assert!(before.enabled && !before.installation_consent);
    let first = sends(&files, 1).unwrap();
    assert_eq!(first["schema"], 2);
    assert!(first.get("installation").is_none() && first.get("contribution").is_none());
    answer(&files, true);
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    let second = sends(&files, 2).unwrap();
    assert_eq!(second["schema"], 5);
    assert_eq!(second["contribution"]["firstDay"], true);
    assert_ne!(second["summary"], first["summary"]);
}

#[test]
fn a_build_that_cannot_share_never_asks() {
    let files = sandbox();
    for surface in [Surface::Setup, Surface::Home] {
        let status = status(&files, false, Some(surface)).unwrap();
        assert!(!status.ask && !status.enabled);
    }
    assert!(!files.state.join("usage-v2.json").exists());
}
