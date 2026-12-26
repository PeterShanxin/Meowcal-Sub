use super::*;

const DAY: i64 = 24 * 60 * 60 * 1000;

pub(crate) struct TestDir(PathBuf);

impl TestDir {
    pub(crate) fn new() -> (Self, Outbox) {
        let dir = std::env::temp_dir().join(format!("meowcal-outbox-{}", Uuid::new_v4()));
        (Self(dir.clone()), Outbox::at(dir))
    }
    fn files(&self) -> usize {
        fs::read_dir(&self.0).map_or(0, |entries| entries.count())
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn report(title: &str) -> Report {
    let payload = b"public title and ciphertext".to_vec();
    Report::new(Uuid::new_v4(), "ocr".into(), title.into(), payload)
}

fn titles(outbox: &Outbox, now: i64) -> Vec<String> {
    let pending = outbox.pending(now);
    pending.into_iter().map(|report| report.title).collect()
}

#[test]
fn a_kept_report_comes_back_unchanged_and_is_not_readable_on_disk() {
    let (dir, outbox) = TestDir::new();
    let first = report("天文台 subtitles");
    outbox.keep(first.id, &first);
    assert_eq!(
        outbox.read(first.id, first.confirmed_at),
        Some(first.clone())
    );
    let file = fs::read(outbox.file(first.id).unwrap()).unwrap();
    for part in ["天文台".as_bytes(), b"public title"] {
        assert!(!file.windows(part.len()).any(|window| window == part));
    }
    // Later tries encrypt again. The first upload stays.
    let mut second = first.clone();
    second.payload = b"another ciphertext".to_vec();
    outbox.keep(first.id, &second);
    assert_eq!(outbox.read(first.id, first.confirmed_at), Some(first));
    assert_eq!(dir.files(), 1);
}

#[test]
fn reports_wait_in_order_until_removed_or_seven_days_old() {
    let (dir, outbox) = TestDir::new();
    let (mut old, mut recent) = (report("Old"), report("Recent"));
    let now = old.confirmed_at;
    old.confirmed_at = now - 6 * DAY;
    recent.confirmed_at = now - DAY;
    for report in [&recent, &old] {
        outbox.keep(report.id, report);
    }
    assert_eq!(titles(&outbox, now), ["Old", "Recent"]);
    assert_eq!(titles(&outbox, now + 2 * DAY), ["Recent"]);
    assert_eq!(dir.files(), 1);
    outbox.delete(&[recent.id, old.id]);
    assert!(titles(&outbox, now).is_empty());
    assert_eq!(dir.files(), 0);
}

#[test]
fn damaged_files_and_interrupted_writes_are_removed() {
    let (dir, outbox) = TestDir::new();
    let whole = report("Whole");
    outbox.keep(whole.id, &whole);
    fs::write(outbox.file(Uuid::new_v4()).unwrap(), b"damaged").unwrap();
    let stage = outbox.file(Uuid::new_v4()).unwrap().with_extension("tmp");
    fs::write(stage, b"half").unwrap();
    assert_eq!(titles(&outbox, whole.confirmed_at), ["Whole"]);
    assert_eq!(dir.files(), 1);
}

#[tokio::test]
async fn a_renewed_report_keeps_its_place_with_a_new_id() {
    let (dir, outbox) = TestDir::new();
    let first = report("Moonrise");
    outbox.keep(first.id, &first);
    let renewed = outbox.renew(first.id, first.clone()).await.unwrap();
    assert_ne!(renewed.id, first.id);
    assert_eq!(outbox.load(first.id).await, Some(renewed));
    assert_eq!(dir.files(), 1);
    // A cancelled report does not come back.
    outbox.delete(&[first.id]);
    assert!(outbox.renew(first.id, first).await.is_none());
    assert_eq!(dir.files(), 0);
}

#[tokio::test]
async fn a_long_run_removes_a_report_seven_days_after_its_confirmation() {
    let (dir, outbox) = TestDir::new();
    let mut first = report("Moonrise");
    first.confirmed_at -= 5 * DAY;
    outbox.keep(first.id, &first);
    // A new ID does not start the seven days again.
    outbox.renew(first.id, first.clone()).await.unwrap();
    let days = |days: u64| SystemTime::now() + Duration::from_secs(days * 24 * 60 * 60);
    outbox.sweep(days(1));
    assert_eq!(dir.files(), 1);
    outbox.sweep(days(3));
    assert_eq!(dir.files(), 0);
}
