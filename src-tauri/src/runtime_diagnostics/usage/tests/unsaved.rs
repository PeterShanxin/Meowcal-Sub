//! Sessions completed while logging was Off count from memory only.
use super::*;

/// What the diagnostics writer does at the end of a session.
fn complete(files: &Files, session: u64, logging_off: bool) {
    let started = SystemTime::now();
    let file = store::file_in(&files.logs, "usage-test", session);
    let mut current = record();
    current.channel = files.channel;
    if !logging_off {
        store::persist(&file, &current).unwrap();
    }
    files
        .enroll((!logging_off).then_some(&file), &current, started)
        .unwrap();
}

fn sessions(body: &str) -> u64 {
    let json: Value = serde_json::from_str(body).unwrap();
    json["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row["latency"].as_array().unwrap())
        .map(|count| count.as_u64().unwrap())
        .sum()
}

fn preview(files: &Files) -> Option<u64> {
    files
        .preview(SystemTime::now())
        .unwrap()
        .map(|body| sessions(&body))
}

fn saved_ledger(files: &Files) -> Value {
    serde_json::from_slice(&fs::read(files.state.join("usage-v2.json")).unwrap()).unwrap()
}

fn log_files(files: &Files) -> usize {
    fs::read_dir(&files.logs).map_or(0, Iterator::count)
}

/// The same profile in a new process: the files stay, the memory does not.
fn restarted(files: &Files) -> Files {
    Files {
        unsaved: Arc::default(),
        ..files.clone()
    }
}

#[test]
fn logging_and_sharing_are_independent() {
    for (logging_off, sharing, counted, saved) in [
        (true, false, None, 0),
        (true, true, Some(1), 0),
        (false, false, None, 1),
        (false, true, Some(1), 1),
    ] {
        let files = sandbox();
        choose(&files, &watch::channel(()).0, sharing).unwrap();
        complete(&files, 1, logging_off);
        assert_eq!(preview(&files), counted, "{logging_off} {sharing}");
        assert_eq!(log_files(&files), saved, "{logging_off} {sharing}");
    }
}

#[tokio::test]
async fn a_summary_from_memory_leaves_no_session_data_on_disk() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    complete(&files, 1, true);
    complete(&files, 2, true);
    let now = SystemTime::now();
    let shown = files.preview(now).unwrap().unwrap();
    let mut sent = None;
    deliver(files.clone(), cancel.subscribe(), now, |body| {
        let ledger = saved_ledger(&files);
        assert_eq!(ledger["pending"]["keys"], serde_json::json!([]));
        assert_eq!(ledger["pending"]["digest"], "");
        assert_eq!(ledger["eligible"], serde_json::json!({}));
        assert_eq!(log_files(&files), 0);
        sent = Some(body);
        async { Outcome::Settled }
    })
    .await
    .unwrap();
    let sent = sent.unwrap();
    assert_eq!(sent, shown);
    assert_eq!(sessions(&sent), 2);
    assert!(saved_ledger(&files)["pending"].is_null());
    assert!(files.preview(now).unwrap().is_none());
}

#[test]
fn saved_and_unsaved_sessions_share_one_summary_a_day() {
    let files = sandbox();
    choose(&files, &watch::channel(()).0, true).unwrap();
    complete(&files, 1, false);
    complete(&files, 2, true);
    let now = SystemTime::now();
    let batch = files.reserve(now).unwrap().unwrap();
    assert_eq!(sessions(&batch.body), 2);
    let ledger = saved_ledger(&files);
    assert_eq!(ledger["pending"]["keys"].as_array().unwrap().len(), 1);
    assert_eq!(ledger["eligible"].as_object().unwrap().len(), 1);
    files.finish(batch.id).unwrap();
    complete(&files, 3, true);
    assert!(files.reserve(now).unwrap().is_none());
    let next = files.reserve(now + DAY).unwrap().unwrap();
    assert_eq!(sessions(&next.body), 1);
}

#[test]
fn an_offline_retry_from_memory_repeats_the_same_bytes() {
    let files = sandbox();
    choose(&files, &watch::channel(()).0, true).unwrap();
    complete(&files, 1, true);
    let now = SystemTime::now();
    let first = files.reserve(now).unwrap().unwrap();
    complete(&files, 2, true);
    complete(&files, 3, false);
    let retry = files.reserve(now + DAY).unwrap().unwrap();
    assert_eq!((first.id, &first.body), (retry.id, &retry.body));
    files.finish(retry.id).unwrap();
    assert_eq!(preview(&files), Some(2));
}

#[test]
fn a_restart_drops_unsaved_sessions_and_never_repeats_an_attempted_one() {
    let files = sandbox();
    choose(&files, &watch::channel(()).0, true).unwrap();
    complete(&files, 1, true);
    assert_eq!(preview(&restarted(&files)), None);

    complete(&files, 2, false);
    let now = SystemTime::now();
    files.reserve(now).unwrap().unwrap();
    let next = restarted(&files);
    // The receiver might have accepted the summary, so its saved row goes too.
    assert!(next.reserve(now + DAY).unwrap().is_none());
    complete(&next, 3, false);
    assert_eq!(preview(&next), Some(1));
    // The first process no longer owns a summary and cannot count it again.
    assert_eq!(preview(&files), Some(1));
}

#[test]
fn a_preview_does_not_use_up_unsaved_sessions() {
    let files = sandbox();
    choose(&files, &watch::channel(()).0, true).unwrap();
    complete(&files, 1, true);
    assert_eq!(preview(&files), Some(1));
    // Another running copy previews and replaces the summary not yet sent.
    let other = restarted(&files);
    complete(&other, 2, true);
    assert_eq!(preview(&other), Some(1));
    assert_eq!(preview(&files), Some(1));
}

#[test]
fn opting_out_clears_unsaved_sessions_in_every_running_copy() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    let other = restarted(&files);
    complete(&files, 1, true);
    complete(&other, 2, true);
    let batch = files.reserve(SystemTime::now()).unwrap().unwrap();
    choose(&files, &cancel, false).unwrap();
    assert!(!files.authorized(batch.id).unwrap());
    complete(&files, 3, true);
    choose(&files, &cancel, true).unwrap();
    for copy in [&*files, &other] {
        assert_eq!(preview(copy), None);
        // This session started before the new choice.
        copy.enroll(None, &record(), SystemTime::UNIX_EPOCH)
            .unwrap();
        assert_eq!(preview(copy), None);
        complete(copy, 4, true);
        assert_eq!(preview(copy), Some(1));
    }
}

#[test]
fn unsaved_sessions_expire_like_saved_ones() {
    let files = sandbox();
    choose(&files, &watch::channel(()).0, true).unwrap();
    complete(&files, 1, true);
    let later = SystemTime::now() + store::RETENTION + Duration::from_secs(1);
    assert!(files.preview(later).unwrap().is_none());
}
