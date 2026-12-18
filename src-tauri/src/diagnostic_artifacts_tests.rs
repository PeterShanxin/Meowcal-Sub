use super::store::*;
use super::*;
use std::path::PathBuf;

fn directory() -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "meowcal-diagnostics-test-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir(&root).unwrap();
    root
}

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
fn capture_png_is_opaque_and_preserves_rgb() {
    let png = encode_frame(vec![0, 0, 255, 255, 255, 0, 0, 0], 2, 1).unwrap();
    let image = image::load_from_memory(&png).unwrap().to_rgba8();
    assert_eq!(image.dimensions(), (2, 1));
    assert_eq!(image.into_raw(), vec![255, 0, 0, 255, 0, 0, 255, 255]);
    assert!(encode_frame(vec![0; 3], 1, 1).is_err());
    assert!(encode_frame(Vec::new(), 0, 0).is_err());
    assert!(encode_frame(Vec::new(), u32::MAX, u32::MAX).is_err());
}

#[tokio::test]
async fn stalled_writer_does_not_wait_or_prepare_more_evidence() {
    let slots = Arc::new(Semaphore::new(1));
    let (started_tx, started_rx) = tokio::sync::oneshot::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    assert!(try_offload(Arc::clone(&slots), || move || {
        let _ = started_tx.send(());
        release_rx.recv().map_err(io::Error::other)?;
        Ok(())
    }));
    started_rx.await.unwrap();
    assert_eq!(slots.available_permits(), 0);
    assert!(!try_offload(
        Arc::clone(&slots),
        || -> fn() -> io::Result<()> { panic!("full slot must not build the payload") }
    ));
    release_tx.send(()).unwrap();
    let permit = tokio::time::timeout(std::time::Duration::from_secs(2), slots.acquire())
        .await
        .unwrap()
        .unwrap();
    drop(permit);
    assert_eq!(slots.available_permits(), 1);

    let (recovered_tx, recovered_rx) = tokio::sync::oneshot::channel();
    assert!(try_offload(Arc::clone(&slots), || move || {
        let _ = recovered_tx.send(());
        Ok(())
    }));
    tokio::time::timeout(std::time::Duration::from_secs(2), recovered_rx)
        .await
        .unwrap()
        .unwrap();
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
fn a_still_screen_saves_its_image_once_per_kind() -> io::Result<()> {
    let root = directory();
    let repeats = Repeats::default();
    let red = || Some((vec![0, 0, 255, 255, 0, 0, 255, 255], 2, 1));
    let blue = || Some((vec![255, 0, 0, 255, 255, 0, 0, 255], 2, 1));
    let save = |kind, frame| {
        save(
            &repeats,
            &root,
            kind,
            serde_json::json!({}),
            frame,
            1 << 20,
            || true,
        )
    };
    let newest = |root: &Path| -> io::Result<PathBuf> { Ok(records(root)?.pop().unwrap().0) };

    let Some(Image::Fresh(_, png)) = save("capture", red())? else {
        panic!("the first frame must be saved");
    };
    let original = newest(&root)?;
    assert!(original.join("input.png").is_file());

    let Some(Image::Repeat {
        png: reused,
        record,
        ..
    }) = save("capture", red())?
    else {
        panic!("an identical frame must reuse the saved image");
    };
    assert_eq!(reused, png);
    let repeat = newest(&root)?;
    assert!(!repeat.join("input.png").exists());
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(repeat.join("record.json"))?)?;
    assert_eq!(json["imageUnchanged"], true);
    assert_eq!(json["imageRecord"], record.as_str());
    assert_eq!(
        original.file_name().unwrap().to_str(),
        Some(record.as_str())
    );

    assert!(matches!(save("ocr", red())?, Some(Image::Fresh(..))));
    assert!(matches!(save("capture", blue())?, Some(Image::Fresh(..))));
    assert!(matches!(
        save(
            "capture",
            Some((vec![0, 0, 255, 255, 0, 0, 255, 255], 1, 2))
        )?,
        Some(Image::Fresh(..))
    ));

    repeats.forget();
    assert!(matches!(save("capture", red())?, Some(Image::Fresh(..))));
    std::fs::remove_dir_all(root)
}

#[test]
fn a_repeat_saves_the_image_again_once_its_original_is_gone() -> io::Result<()> {
    let root = directory();
    let repeats = Repeats::default();
    let red = || Some((vec![0, 0, 255, 255, 0, 0, 255, 255], 2, 1));
    let save = |frame| {
        save(
            &repeats,
            &root,
            "capture",
            serde_json::json!({}),
            frame,
            1 << 20,
            || true,
        )
    };
    save(red())?;
    let original = records(&root)?.pop().unwrap().0;
    std::fs::remove_file(original.join("input.png"))?;
    assert!(matches!(save(red())?, Some(Image::Fresh(..))));
    std::fs::remove_dir_all(root)
}

#[test]
fn a_repeat_whose_original_goes_while_it_waits_saves_the_image_again() -> io::Result<()> {
    let root = directory();
    let repeats = Repeats::default();
    let red = || Some((vec![0, 0, 255, 255, 0, 0, 255, 255], 2, 1));
    let save = |allowed: &dyn Fn() -> bool| {
        save(
            &repeats,
            &root,
            "capture",
            serde_json::json!({}),
            red(),
            1 << 20,
            allowed,
        )
    };
    save(&|| true)?;
    let original = records(&root)?.pop().unwrap().0;
    // Another process prunes the original after this one chose to repeat it.
    let pruned = std::sync::Once::new();
    let image = save(&|| {
        pruned.call_once(|| std::fs::remove_dir_all(&original).unwrap());
        true
    })?;
    assert!(matches!(image, Some(Image::Fresh(..))));
    let saved = records(&root)?;
    assert_eq!(saved.len(), 1);
    assert!(saved[0].0.join("input.png").is_file());
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(saved[0].0.join("record.json"))?)?;
    assert!(json.get("imageUnchanged").is_none());
    assert!(json.get("imageRecord").is_none());
    std::fs::remove_dir_all(root)
}

#[test]
fn pruning_keeps_the_record_a_repeat_names() -> io::Result<()> {
    let root = directory();
    write_record(&root, b"12345", Some(b"abcde"), 20, || true)?;
    let named = records(&root)?[0].0.clone();
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record(&root, b"12345", Some(b"abcde"), 20, || true)?;
    let other = records(&root)?[1].0.clone();
    std::thread::sleep(std::time::Duration::from_millis(1));
    write_record_keeping(&root, b"12345", None, 20, || true, Some(&named))?;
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
