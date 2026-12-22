use super::*;
use std::fs;
use std::io::Result;

const DAY: u64 = 24 * 60 * 60;
const ROOMY: u64 = 1 << 20;

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("log-retention-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(path.join("verbose")).unwrap();
        Self(path)
    }

    fn file(&self, name: &str, bytes: usize, age: Duration) -> PathBuf {
        let path = self.0.join(name);
        fs::write(&path, vec![b'x'; bytes]).unwrap();
        set_age(&path, age);
        path
    }

    /// A record as the evidence writer names it. `id` also orders the names.
    fn record(&self, id: u32, json: usize, png: usize, age: Duration) -> PathBuf {
        let name = format!("verbose/record-{id:020}-1-1");
        fs::create_dir(self.0.join(&name)).unwrap();
        self.file(&format!("{name}/record.json"), json, age);
        if png > 0 {
            self.file(&format!("{name}/input.png"), png, age);
        }
        self.0.join(name)
    }

    fn repeat(&self, image: &Path, repeat: &Path) {
        let name = repeat.file_name().unwrap().as_encoded_bytes();
        fs::write(image.join("newest-repeat"), name).unwrap();
    }

    fn sweep(&self, limit: u64) -> u64 {
        sweep(&self.0, None, now(), limit)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// One fixed time, so boundary ages are exact.
fn now() -> SystemTime {
    static NOW: std::sync::OnceLock<SystemTime> = std::sync::OnceLock::new();
    *NOW.get_or_init(|| {
        let seconds = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        SystemTime::UNIX_EPOCH + Duration::from_secs(seconds)
    })
}

fn set_age(path: &Path, age: Duration) {
    // Windows refuses to set times on a read-only handle, so open for write.
    let file = fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_times(fs::FileTimes::new().set_modified(now() - age))
        .unwrap();
}

fn hours(count: u64) -> Duration {
    Duration::from_secs(count * 60 * 60)
}

fn days(count: u64) -> Duration {
    Duration::from_secs(count * DAY)
}

#[test]
fn everything_older_than_seven_days_goes_even_under_the_size_limit() {
    let folder = Folder::new();
    let second = Duration::from_secs(1);
    let expired = [
        folder.file("meowcal-sub_prod_a_1.log", 5, days(7) + second),
        folder.file("meowcal-sub_2026-07-01_10-00-00.log", 5, days(30)),
        folder.file("meowcal-sub_prod_a_1_s1.runtime.json", 5, days(7) + second),
        folder.record(1, 5, 5, days(7) + second),
    ];
    let kept = [
        folder.file("meowcal-sub_prod_b_2.log", 5, days(7)),
        folder.file("meowcal-sub_prod_b_2_s1.runtime.json", 5, days(7)),
        folder.record(2, 5, 5, days(7)),
    ];
    assert_eq!(folder.sweep(ROOMY), 10);
    assert!(expired.iter().all(|path| !path.exists()));
    assert!(kept.iter().all(|path| path.exists()));
}

#[test]
fn the_size_limit_is_shared_and_removes_the_oldest_first() {
    let folder = Folder::new();
    let record = folder.record(1, 5, 5, hours(4));
    let log = folder.file("meowcal-sub_prod_a_1.log", 10, hours(3));
    let runtime = folder.file("meowcal-sub_prod_a_1_s1.runtime.json", 10, hours(2));
    let newest = folder.record(2, 5, 5, hours(1));
    // Each kind fits alone; together they are exactly at the limit.
    assert_eq!(folder.sweep(40), 20);
    assert!(record.exists() && log.exists() && runtime.exists() && newest.exists());

    assert_eq!(folder.sweep(39), 20);
    assert!(!record.exists());
    assert!(log.exists());

    assert_eq!(folder.sweep(20), 10);
    assert!(!log.exists());
    assert!(runtime.exists() && newest.exists());
}

#[test]
fn expired_items_go_first_and_fresh_ones_that_then_fit_stay() {
    let folder = Folder::new();
    let expired = folder.record(9, 5, 15, days(8));
    let older = folder.file("meowcal-sub_prod_a_1.log", 10, hours(2));
    let newer = folder.record(1, 5, 5, hours(1));
    assert_eq!(folder.sweep(20), 10);
    assert!(!expired.exists());
    assert!(older.exists() && newer.exists());
}

#[test]
fn the_log_in_use_stays_even_when_it_exceeds_the_limit() {
    let folder = Folder::new();
    let active = folder.file("meowcal-sub_prod_a_1.log", 50, days(9));
    let other = folder.file("meowcal-sub_prod_b_2.log", 5, hours(1));
    assert_eq!(sweep(&folder.0, Some(&active), now(), 20), 50);
    assert!(active.exists());
    assert!(!other.exists());
}

#[test]
fn files_the_app_did_not_create_are_never_removed() {
    let folder = Folder::new();
    let foreign = [
        folder.file("notes.txt", 5, days(30)),
        folder.file("another-app.log", 5, days(30)),
        folder.file("settings.json", 5, days(30)),
        folder.file("copy.runtime.json", 5, days(30)),
        folder.file("verbose/notes.txt", 5, days(30)),
    ];
    let named_like_a_log = folder.0.join("meowcal-sub_folder.log");
    fs::create_dir(&named_like_a_log).unwrap();
    // A record that gained a file is kept whole.
    let edited = folder.record(1, 5, 5, days(30));
    fs::write(edited.join("original.jpg"), b"mine").unwrap();
    folder.sweep(0);
    assert!(foreign.iter().all(|path| path.exists()));
    assert!(named_like_a_log.exists());
    assert_eq!(fs::read_dir(&edited).unwrap().count(), 3);
}

#[test]
fn an_image_goes_only_after_its_newest_repeat() {
    let folder = Folder::new();
    let image = folder.record(1, 5, 5, days(8));
    let first = folder.record(2, 5, 0, days(8));
    let newest = folder.record(3, 5, 0, days(6));
    folder.repeat(&image, &newest);
    folder.sweep(ROOMY);
    assert!(image.exists() && newest.exists());
    assert!(!first.exists());

    // Freeing the repeat is enough, so its image stays.
    let image_size: u64 = 10 + newest.file_name().unwrap().len() as u64;
    folder.sweep(image_size);
    assert!(image.exists());
    assert!(!newest.exists());

    // Without a repeat the image has its own age again.
    folder.sweep(ROOMY);
    assert!(!image.exists());
}

#[test]
fn an_expired_image_goes_together_with_its_expired_repeat() {
    let folder = Folder::new();
    let image = folder.record(1, 5, 5, days(9));
    let repeat = folder.record(2, 5, 0, days(8));
    folder.repeat(&image, &repeat);
    folder.sweep(ROOMY);
    assert!(!image.exists() && !repeat.exists());
}

#[test]
fn an_interrupted_record_is_removed_like_a_complete_one() {
    let folder = Folder::new();
    let partial = folder.record(1, 5, 5, days(8));
    fs::remove_file(partial.join("record.json")).unwrap();
    let pending = folder.record(2, 5, 5, days(8));
    fs::write(pending.join("newest-repeat.pending"), b"rec").unwrap();
    let empty = folder.0.join("verbose/record-00000000000000000003-1-1");
    fs::create_dir(&empty).unwrap();
    folder.sweep(ROOMY);
    assert!(!partial.exists() && !pending.exists());
    assert!(empty.exists(), "a record being written now is not expired");
    sweep(&folder.0, None, now() + days(8), ROOMY);
    assert!(!empty.exists());
}

#[test]
fn evidence_waits_for_the_next_sweep_while_another_writer_holds_the_lock() -> Result<()> {
    let folder = Folder::new();
    let records = [
        folder.record(1, 5, 5, days(8)),
        folder.record(2, 5, 5, days(8)),
    ];
    let log = folder.file("meowcal-sub_prod_a_1.log", 5, days(7) + hours(1));
    let lock = fs::File::create(folder.0.join("verbose/.writer.lock"))?;
    lock.lock()?;
    let started = Instant::now();
    folder.sweep(ROOMY);
    assert!(
        started.elapsed() < Duration::from_secs(4),
        "waits only once"
    );
    assert!(records.iter().all(|path| path.exists()));
    assert!(!log.exists());
    drop(lock);
    folder.sweep(ROOMY);
    assert!(records.iter().all(|path| !path.exists()));
    Ok(())
}

#[test]
fn a_writer_waiting_for_the_lock_does_not_stop_the_sweep_halfway() {
    let folder = Folder::new();
    let records: Vec<_> = (1..=20)
        .map(|id| folder.record(id, 5, 5, days(8)))
        .collect();
    let (swept, sweeping) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        let (first, lock) = (&records[0], folder.0.join("verbose/.writer.lock"));
        scope.spawn(move || {
            while first.exists() {
                std::thread::yield_now();
            }
            let lock = fs::OpenOptions::new().write(true).open(lock).unwrap();
            lock.lock().unwrap();
            let _ = sweeping.recv();
        });
        folder.sweep(ROOMY);
        drop(swept);
    });
    assert!(records.iter().all(|path| !path.exists()));
}

#[test]
fn removing_evidence_invalidates_every_remembered_listing() -> Result<()> {
    let folder = Folder::new();
    folder.record(1, 5, 5, days(8));
    let lock = folder.0.join("verbose/.writer.lock");
    fs::write(&lock, std::process::id().to_string())?;
    folder.sweep(ROOMY);
    assert!(fs::read(&lock)?.is_empty());
    Ok(())
}

#[test]
fn a_missing_folder_is_not_created() {
    let folder = Folder::new();
    let missing = folder.0.join("missing");
    assert_eq!(sweep(&missing, None, now(), 0), 0);
    assert!(!missing.exists());
}

#[cfg(windows)]
#[test]
fn a_locked_image_keeps_its_record_whole_and_the_rest_still_goes() -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let folder = Folder::new();
    let locked = folder.record(1, 5, 5, days(9));
    let next = folder.record(2, 5, 5, days(8));
    let viewer = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(locked.join("input.png"))?;
    folder.sweep(ROOMY);
    assert!(locked.join("record.json").exists());
    assert!(!next.exists());
    drop(viewer);
    folder.sweep(ROOMY);
    assert!(!locked.exists());
    Ok(())
}

/// `link` leads to the folder `target`. A junction needs no privilege.
fn link_folder(target: &Path, link: &Path) {
    // mklink reads a forward slash as an option.
    #[cfg(windows)]
    let native = |path: &Path| path.components().collect::<PathBuf>();
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(native(link))
        .arg(native(target))
        .status()
        .unwrap()
        .success());
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
}

#[test]
fn links_are_never_followed() -> Result<()> {
    let folder = Folder::new();
    let outside = Folder::new();
    let record = outside.record(1, 5, 5, days(30));
    link_folder(
        &record,
        &folder.0.join("verbose/record-00000000000000000001-1-1"),
    );
    folder.sweep(0);
    assert!(record.join("input.png").exists());

    // The whole evidence folder can be a link too.
    let linked = Folder::new();
    fs::remove_dir(linked.0.join("verbose"))?;
    link_folder(&outside.0.join("verbose"), &linked.0.join("verbose"));
    linked.sweep(0);
    assert!(record.join("record.json").exists());

    #[cfg(unix)]
    {
        let log = outside.file("meowcal-sub_prod_a_1.log", 5, days(30));
        let link = folder.0.join("meowcal-sub_prod_a_1.log");
        std::os::unix::fs::symlink(&log, &link)?;
        folder.sweep(0);
        assert!(log.exists() && link.symlink_metadata().is_ok());
    }
    Ok(())
}
