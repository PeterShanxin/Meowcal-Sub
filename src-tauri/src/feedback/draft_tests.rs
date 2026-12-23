use super::*;
use serde_json::json;

struct TestDir(PathBuf);

impl TestDir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("meowcal-drafts-{}", Uuid::new_v4())))
    }

    fn document(&self) -> PathBuf {
        self.0.join("general").join(DOCUMENT)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn frame(header: &Value, data: &[u8]) -> Vec<u8> {
    let header = serde_json::to_vec(header).unwrap();
    let mut bytes = (header.len() as u32).to_be_bytes().to_vec();
    bytes.extend(header);
    bytes.extend(data);
    bytes
}

fn request(slot: &str, title: &str, files: &[&[u8]], added: &[&[u8]]) -> Vec<u8> {
    let header = json!({
        "slot": slot,
        "draft": { "title": title },
        "files": files.iter().map(|bytes| hash(bytes)).collect::<Vec<_>>(),
        "added": added
            .iter()
            .map(|bytes| json!({ "digest": hash(bytes), "size": bytes.len() }))
            .collect::<Vec<_>>(),
    });
    frame(&header, &added.concat())
}

fn restored(root: &Path, slot: Slot) -> Option<(Value, Vec<u8>)> {
    let bytes = load(root, slot, SystemTime::now()).unwrap();
    if bytes.is_empty() {
        return None;
    }
    let (header, data) = split(&bytes).unwrap();
    Some((serde_json::from_slice(header).unwrap(), data.to_vec()))
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

const NOTE: &[u8] = b"Fictional observatory note";
const SCENE: &[u8] = b"Fictional moonrise scene";

#[test]
fn text_and_files_come_back_and_are_not_readable_on_disk() {
    let dir = TestDir::new();
    save(
        &dir.0,
        &request("general", "Moonrise", &[NOTE, SCENE], &[NOTE, SCENE]),
    )
    .unwrap();
    // A later change of the text does not send the files again.
    save(&dir.0, &request("general", "Moonset", &[NOTE, SCENE], &[])).unwrap();
    let (header, data) = restored(&dir.0, Slot::General).unwrap();
    assert_eq!(
        header,
        json!({
            "draft": { "title": "Moonset" },
            "files": [
                { "digest": hash(NOTE), "size": NOTE.len() },
                { "digest": hash(SCENE), "size": SCENE.len() },
            ],
        })
    );
    assert_eq!(data, [NOTE, SCENE].concat());
    for (name, plain) in [
        (DOCUMENT.to_owned(), b"Moonset".as_slice()),
        (hash(NOTE), NOTE),
    ] {
        let stored = fs::read(dir.0.join("general").join(name)).unwrap();
        assert!(!stored.windows(plain.len()).any(|part| part == plain));
    }
}

#[test]
fn a_file_that_the_draft_no_longer_names_is_deleted() {
    let dir = TestDir::new();
    save(
        &dir.0,
        &request("general", "A", &[NOTE, SCENE], &[NOTE, SCENE]),
    )
    .unwrap();
    save(&dir.0, &request("general", "A", &[SCENE], &[])).unwrap();
    assert_eq!(
        names(&dir.0.join("general")),
        [hash(SCENE), DOCUMENT.into()]
    );
}

#[test]
fn general_and_error_drafts_are_separate() {
    let dir = TestDir::new();
    save(&dir.0, &request("general", "Idea", &[], &[])).unwrap();
    save(&dir.0, &request("error", "Fault", &[], &[])).unwrap();
    discard(&dir.0, Slot::Error).unwrap();
    assert!(restored(&dir.0, Slot::Error).is_none());
    assert_eq!(
        restored(&dir.0, Slot::General).unwrap().0["draft"]["title"],
        "Idea"
    );
}

#[test]
fn a_damaged_or_deleted_file_leaves_the_rest_of_the_draft() {
    let dir = TestDir::new();
    let files = [NOTE, SCENE, b"Fictional log".as_slice()];
    save(&dir.0, &request("general", "Moonrise", &files, &files)).unwrap();
    fs::write(dir.0.join("general").join(hash(NOTE)), b"damaged").unwrap();
    fs::remove_file(dir.0.join("general").join(hash(SCENE))).unwrap();
    let (header, data) = restored(&dir.0, Slot::General).unwrap();
    assert_eq!(header["draft"]["title"], "Moonrise");
    assert_eq!(header["files"][0]["size"], Value::Null);
    assert_eq!(header["files"][1]["size"], Value::Null);
    assert_eq!(data, files[2]);
}

#[test]
fn a_file_that_cannot_be_opened_is_not_reported_as_gone() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = TestDir::new();
    save(&dir.0, &request("general", "Moonrise", &[NOTE], &[NOTE])).unwrap();
    let path = dir.0.join("general").join(hash(NOTE));
    let held = OpenOptions::new().read(true).share_mode(0).open(&path);
    let error = load(&dir.0, Slot::General, SystemTime::now()).unwrap_err();
    assert_eq!(error.code(), "FEEDBACK_DRAFT_UNAVAILABLE");
    drop(held);
    assert_eq!(restored(&dir.0, Slot::General).unwrap().1, NOTE);
}

#[test]
fn a_save_that_fails_keeps_the_last_saved_draft() {
    let dir = TestDir::new();
    save(&dir.0, &request("general", "Kept", &[NOTE], &[NOTE])).unwrap();
    // The named file is not in the store, so the form has to send it.
    let error = save(&dir.0, &request("general", "Lost", &[NOTE, SCENE], &[])).unwrap_err();
    assert_eq!(error.code(), "FEEDBACK_DRAFT_FILE_MISSING");
    // A directory in the way makes the write itself fail.
    fs::create_dir_all(dir.0.join("general").join(hash(SCENE)).join("blocked")).unwrap();
    let error = save(
        &dir.0,
        &request("general", "Lost", &[NOTE, SCENE], &[SCENE]),
    )
    .unwrap_err();
    assert_eq!(error.code(), "FEEDBACK_DRAFT_UNAVAILABLE");
    let (header, data) = restored(&dir.0, Slot::General).unwrap();
    assert_eq!(header["draft"]["title"], "Kept");
    assert_eq!(data, NOTE);
    assert!(names(&dir.0.join("general"))
        .iter()
        .all(|name| !name.ends_with(".tmp")));
}

#[test]
fn malformed_saves_are_refused() {
    let dir = TestDir::new();
    let valid = request("general", "A", &[NOTE], &[NOTE]);
    let header = |files: Value, added: Value| {
        frame(
            &json!({ "slot": "general", "draft": {}, "files": files, "added": added }),
            NOTE,
        )
    };
    let added = json!([{ "digest": hash(NOTE), "size": NOTE.len() }]);
    for request in [
        vec![],
        valid[..valid.len() - 1].to_vec(),
        [valid.as_slice(), b"x"].concat(),
        header(json!(["../config.json"]), json!([])),
        header(json!([]), added),
        header(
            json!([hash(SCENE)]),
            json!([{ "digest": hash(SCENE), "size": NOTE.len() }]),
        ),
        request("settings", "A", &[], &[]),
    ] {
        assert!(matches!(save(&dir.0, &request), Err(DraftError::Invalid)));
    }
    assert!(!dir.0.exists());
}

#[test]
fn a_damaged_document_is_an_error_and_the_next_save_replaces_it() {
    let dir = TestDir::new();
    save(&dir.0, &request("general", "A", &[], &[])).unwrap();
    fs::write(dir.document(), b"damaged").unwrap();
    let error = load(&dir.0, Slot::General, SystemTime::now()).unwrap_err();
    assert_eq!(error.code(), "FEEDBACK_DRAFT_DAMAGED");
    save(&dir.0, &request("general", "B", &[], &[])).unwrap();
    assert_eq!(
        restored(&dir.0, Slot::General).unwrap().0["draft"]["title"],
        "B"
    );
}

#[test]
fn a_draft_expires_seven_days_after_its_last_change() {
    let dir = TestDir::new();
    let day = Duration::from_secs(24 * 60 * 60);
    let minute = Duration::from_secs(60);
    for by_sweep in [true, false] {
        save(&dir.0, &request("general", "A", &[NOTE], &[NOTE])).unwrap();
        let end = |now| match by_sweep {
            true => sweep(&dir.0, now).unwrap(),
            false => drop(load(&dir.0, Slot::General, now).unwrap()),
        };
        end(SystemTime::now() + 7 * day - minute);
        assert!(dir.document().exists());
        end(SystemTime::now() + 7 * day + minute);
        assert!(!dir.0.join("general").exists());
    }
}

#[test]
fn an_empty_store_has_no_drafts_and_creates_nothing() {
    let dir = TestDir::new();
    assert!(restored(&dir.0, Slot::General).is_none());
    discard(&dir.0, Slot::General).unwrap();
    sweep(&dir.0, SystemTime::now()).unwrap();
    assert!(!dir.0.exists());
}
