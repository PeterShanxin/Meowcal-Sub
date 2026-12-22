use super::scratch_directory as directory;
use super::*;

#[test]
fn storage_is_bounded_during_a_running_session() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"12345", Some(b"abcde"), 20, || true)?;
    let first = records(&root)?[0].0.clone();
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record(&root, b"12345", Some(b"abcde"), 20, || true)?;
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record(&root, b"12345", Some(b"abcde"), 20, || true)?;
    assert!(!first.exists());
    assert_eq!(
        records(&root)?.iter().map(|(_, size)| size).sum::<u64>(),
        20
    );
    std::fs::remove_dir_all(root)
}

#[test]
fn oversized_records_do_not_evict_existing_evidence() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"kept", None, 10, || true)?;
    assert!(write_record(&root, b"longer than allowed", None, 10, || true).is_err());
    assert_eq!(records(&root)?.len(), 1);
    std::fs::remove_dir_all(root)
}

#[test]
fn unrelated_files_and_modified_records_are_preserved() -> io::Result<()> {
    let root = directory();
    std::fs::write(root.join("notes.txt"), b"user data")?;
    write_record(&root, b"record", None, 10, || true)?;
    let record = records(&root)?[0].0.clone();
    std::fs::write(record.join("original.jpg"), b"user data")?;
    assert!(write_record(&root, b"new record", None, 10, || true).is_err());
    assert_eq!(std::fs::read(root.join("notes.txt"))?, b"user data");
    assert_eq!(std::fs::read(record.join("original.jpg"))?, b"user data");
    std::fs::remove_dir_all(root)
}

#[test]
fn simultaneous_writers_keep_both_records() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"kept", None, 20, || true)?;
    let lock = std::fs::OpenOptions::new()
        .write(true)
        .open(root.join(".writer.lock"))?;
    lock.lock()?;
    let other_root = root.clone();
    let writer =
        std::thread::spawn(move || write_record(&other_root, b"new record", None, 20, || true));
    drop(lock);
    writer.join().unwrap()?;
    assert_eq!(records(&root)?.len(), 2);
    std::fs::remove_dir_all(root)
}

#[test]
fn ownership_names_are_narrow() {
    assert!(owned_name("record-000123-42-1"));
    for name in [
        "notes",
        "record-notes",
        "record-1-2-",
        "record-1-2-3-backup",
    ] {
        assert!(!owned_name(name));
    }
}

#[cfg(unix)]
#[test]
fn links_are_not_followed_or_removed() -> io::Result<()> {
    let root = directory();
    let external = directory();
    std::fs::write(external.join("record.json"), b"keep")?;
    std::os::unix::fs::symlink(&external, root.join("record-1-2-3"))?;
    write_record(&root, b"new", None, 3, || true)?;
    assert_eq!(std::fs::read(external.join("record.json"))?, b"keep");
    assert!(write_record(&root.join("record-1-2-3"), b"new", None, 3, || true).is_err());
    std::fs::remove_dir_all(root)?;
    std::fs::remove_dir_all(external)
}

#[test]
fn disabling_before_write_preserves_existing_evidence() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"kept", None, 5, || true)?;
    write_record(&root, b"new", None, 5, || false)?;
    let existing = records(&root)?;
    assert_eq!(existing.len(), 1);
    assert_eq!(std::fs::read(existing[0].0.join("record.json"))?, b"kept");
    std::fs::remove_dir_all(root)
}

#[test]
fn writer_rechecks_evidence_permission_after_waiting_for_disk() -> io::Result<()> {
    use std::sync::atomic::AtomicBool;

    let root = directory();
    write_record(&root, b"before", None, 32, || true)?;
    let owner = std::fs::OpenOptions::new()
        .write(true)
        .open(root.join(".writer.lock"))?;
    owner.lock()?;

    let permitted = AtomicBool::new(true);
    let allowed = || permitted.load(Ordering::SeqCst);
    std::thread::scope(|scope| -> io::Result<()> {
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (checked_tx, checked_rx) = std::sync::mpsc::channel();
        let root = &root;
        let pending = scope.spawn(move || {
            started_tx.send(()).unwrap();
            write_record(root, b"pending", None, 32, || {
                checked_tx.send(()).unwrap();
                allowed()
            })
        });
        started_rx.recv().unwrap();
        let checked_while_locked = checked_rx.try_recv().is_ok();
        permitted.store(false, Ordering::SeqCst);
        drop(owner);
        pending.join().unwrap()?;
        assert!(!checked_while_locked);
        Ok(())
    })?;
    let existing = records(&root)?;
    assert_eq!(existing.len(), 1);
    assert_eq!(std::fs::read(existing[0].0.join("record.json"))?, b"before");

    permitted.store(true, Ordering::SeqCst);
    write_record(&root, b"resumed", None, 32, allowed)?;
    assert_eq!(records(&root)?.len(), 2);
    std::fs::remove_dir_all(root)
}

#[test]
fn a_stalled_external_writer_has_a_bounded_wait() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"kept", None, 10, || true)?;
    let owner = std::fs::OpenOptions::new()
        .write(true)
        .open(root.join(".writer.lock"))?;
    owner.lock()?;
    let contender = std::fs::OpenOptions::new()
        .write(true)
        .open(root.join(".writer.lock"))?;
    assert!(lock_writer(&contender, std::time::Duration::ZERO).is_err());
    drop(contender);
    drop(owner);
    std::fs::remove_dir_all(root)
}

#[test]
fn pruning_keeps_the_record_a_repeat_names() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"12345", Some(b"abcde"), 70, || true)?;
    let named = records(&root)?[0].0.clone();
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record(&root, &[b'x'; 50], None, 70, || true)?;
    let other = records(&root)?[1].0.clone();
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record_keeping(&root, b"12345", None, 70, || true, Some(&named))?;
    assert!(named.exists());
    assert!(!other.exists());
    std::fs::remove_dir_all(root)
}

#[test]
fn pruning_keeps_an_original_until_its_newest_repeat_goes() -> io::Result<()> {
    let root = directory();
    let pause = || std::thread::sleep(std::time::Duration::from_millis(1));
    let total =
        |root: &Path| -> io::Result<u64> { Ok(records(root)?.iter().map(|(_, size)| size).sum()) };
    let roomy = 1 << 20;
    let original =
        write_record_keeping(&root, b"12345", Some(b"abcde"), roomy, || true, None)?.unwrap();
    pause();
    let first =
        write_record_keeping(&root, b"12345", None, roomy, || true, Some(&original))?.unwrap();
    pause();
    let second =
        write_record_keeping(&root, b"12345", None, roomy, || true, Some(&original))?.unwrap();
    pause();

    // Freeing one repeat is enough: the original stays for the newer one.
    write_record(&root, b"12345", None, total(&root)?, || true)?;
    assert!(original.exists());
    assert!(!first.exists());
    assert!(second.exists());
    pause();

    // Once its newest repeat goes, the original goes with it.
    write_record(&root, b"12345", None, total(&root)? - 1, || true)?;
    assert!(!original.exists());
    assert!(!second.exists());
    assert_eq!(records(&root)?.len(), 2);
    std::fs::remove_dir_all(root)
}

#[test]
fn the_repeat_marker_is_replaced_whole() -> io::Result<()> {
    let root = directory();
    let original =
        write_record_keeping(&root, b"12345", Some(b"abcde"), 1 << 20, || true, None)?.unwrap();
    let repeat =
        write_record_keeping(&root, b"12345", None, 1 << 20, || true, Some(&original))?.unwrap();
    let marker = std::fs::read(original.join("newest-repeat"))?;
    assert_eq!(marker, repeat.file_name().unwrap().as_encoded_bytes());
    assert!(!original.join("newest-repeat.pending").exists());

    // A pending marker left by a failed write is pruned with its record.
    std::fs::remove_dir_all(&repeat)?;
    std::fs::write(original.join("newest-repeat.pending"), b"rec")?;
    write_record(&root, b"12345", None, 15, || true)?;
    assert!(!original.exists());
    std::fs::remove_dir_all(root)
}

#[test]
fn record_names_keep_order_when_the_clock_goes_back() -> io::Result<()> {
    let root = directory();
    let ahead = root.join("record-90000000000000000000-1-1");
    std::fs::create_dir(&ahead)?;
    std::fs::write(ahead.join("record.json"), b"ahead")?;
    let written = write_record_keeping(&root, b"later", None, 1 << 20, || true, None)?.unwrap();
    assert_eq!(records(&root)?.pop().unwrap().0, written);
    std::fs::remove_dir_all(root)
}

#[test]
fn a_record_another_writer_added_counts_towards_the_limit() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"first", None, 20, || true)?;
    write_record(&root, b"second", None, 20, || true)?;
    // Another process writes without this one seeing it happen. Its record
    // may share the directory's modified time with the write before it.
    std::fs::write(root.join(".writer.lock"), b"1")?;
    let foreign = root.join(format!("record-{:020}-1-1", u128::MAX / 2));
    std::fs::create_dir(&foreign)?;
    std::fs::write(foreign.join("record.json"), b"0123456789")?;
    std::thread::sleep(std::time::Duration::from_millis(80));
    write_record(&root, b"third", None, 20, || true)?;
    let left = records(&root)?;
    assert!(left.iter().map(|(_, size)| size).sum::<u64>() <= 20);
    assert!(left.iter().any(|(path, _)| path == &foreign));
    std::fs::remove_dir_all(root)
}

#[test]
fn many_writes_in_a_row_stay_under_the_limit() -> io::Result<()> {
    let root = directory();
    for round in 0..40 {
        // Some writes come late enough to use the remembered records.
        if round % 8 == 7 {
            std::thread::sleep(std::time::Duration::from_millis(80));
        }
        write_record(&root, b"0123456789", None, 35, || true)?;
        assert!(records(&root)?.iter().map(|(_, size)| size).sum::<u64>() <= 35);
    }
    assert_eq!(records(&root)?.len(), 3);
    std::fs::remove_dir_all(root)
}

#[test]
fn repeat_marker_is_included_in_the_storage_budget() -> io::Result<()> {
    let root = directory();
    let original =
        write_record_keeping(&root, b"12345", Some(b"abcde"), 100, || true, None)?.unwrap();
    let before = records(&root)?;
    assert!(write_record_keeping(&root, b"12345", None, 20, || true, Some(&original)).is_err());
    assert_eq!(records(&root)?, before);
    let repeat =
        write_record_keeping(&root, b"12345", None, 100, || true, Some(&original))?.unwrap();
    let limit = records(&root)?.iter().map(|(_, size)| size).sum::<u64>();
    let _next =
        write_record_keeping(&root, b"new", None, limit, || true, Some(&original))?.unwrap();
    assert!(!repeat.exists());
    assert!(records(&root)?.iter().map(|(_, size)| size).sum::<u64>() <= limit);
    std::fs::remove_dir_all(root)
}

#[test]
fn interrupted_writer_invalidates_a_cached_listing() -> io::Result<()> {
    const CHILD_ROOT: &str = "MEOWCAL_TEST_INTERRUPTED_WRITER_ROOT";
    if let Some(root) = std::env::var_os(CHILD_ROOT) {
        let root = PathBuf::from(root);
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(root.join(".writer.lock"))?;
        lock_writer(&lock, std::time::Duration::from_secs(2))?;
        mark_dirty(&lock)?;
        let original = records(&root)?[0].0.clone();
        std::fs::write(original.join("record.json"), [b'x'; 18])?;
        // Exit without signing or unwinding the writer lock.
        std::process::exit(0);
    }
    let root = directory();
    write_record(&root, b"first", None, 20, || true)?;
    let test = format!(
        "{}::interrupted_writer_invalidates_a_cached_listing",
        module_path!().split_once("::").unwrap().1
    );
    let status = std::process::Command::new(std::env::current_exe()?)
        .args(["--exact", &test, "--nocapture"])
        .env(CHILD_ROOT, &root)
        .status()?;
    assert!(status.success());
    assert_eq!(records(&root)?[0].1, 18);
    // Past the window in which an equal modified time is not trusted.
    std::thread::sleep(std::time::Duration::from_millis(60));
    write_record(&root, b"third", None, 20, || true)?;
    assert_eq!(records(&root)?.iter().map(|(_, size)| size).sum::<u64>(), 5);
    std::fs::remove_dir_all(root)
}
