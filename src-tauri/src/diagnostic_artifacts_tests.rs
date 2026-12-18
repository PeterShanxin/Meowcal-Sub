use super::store::scratch_directory as directory;
use super::store::*;
use super::*;
use std::path::PathBuf;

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
