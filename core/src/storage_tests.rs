use super::*;
use sha2::{Digest, Sha256};
use std::io::Write;

#[tokio::test]
async fn complete_verification_checks_both_components_and_reports_runtime_errors_first() {
    let mut manifest = EngineManifest::shipped().unwrap();
    let runtime = manifest.runtime_for_current_arch().unwrap();
    let root = std::env::temp_dir().join(format!(
        "core-verify-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let paths = HyMtInstallPaths::from_cache_root(&root, &manifest, runtime);
    std::fs::create_dir_all(paths.executable.parent().unwrap()).unwrap();
    std::fs::create_dir_all(&paths.model_dir).unwrap();
    let mut zip = zip::ZipWriter::new(File::create(&paths.runtime_archive).unwrap());
    for (name, bytes) in [
        (runtime.executable.relative_path.as_str(), b"exe".as_slice()),
        ("engine.dll", b"dll".as_slice()),
    ] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
        std::fs::write(paths.runtime_dir.join(name), bytes).unwrap();
    }
    drop(zip.finish().unwrap());
    let archive = std::fs::read(&paths.runtime_archive).unwrap();
    let hash = |bytes: &[u8]| crate::sha256::encode_hex(&Sha256::digest(bytes).into());
    let arch = runtime.architecture;
    let runtime = manifest
        .runtimes
        .iter_mut()
        .find(|r| r.architecture == arch)
        .unwrap();
    runtime.archive.size_bytes = archive.len() as u64;
    runtime.archive.sha256 = hash(&archive);
    runtime.executable.size_bytes = 3;
    runtime.executable.sha256 = hash(b"exe");
    manifest.model.artifact.size_bytes = 5;
    manifest.model.artifact.sha256 = hash(b"model");

    std::fs::write(&paths.model, b"model").unwrap();
    verify(&paths, &manifest).await.unwrap();
    std::fs::write(&paths.model, b"other").unwrap();
    verify_runtime(&paths, &manifest).await.unwrap();
    assert!(verify(&paths, &manifest)
        .await
        .unwrap_err()
        .starts_with("CORE_ASSETS_UNVERIFIED"));

    let dll = paths.runtime_dir.join("engine.dll");
    std::fs::write(&dll, b"bad").unwrap();
    for model in [b"other", b"model"] {
        std::fs::write(&paths.model, model).unwrap();
        assert_eq!(
            verify(&paths, &manifest).await.unwrap_err(),
            "CORE_RUNTIME_TREE_UNVERIFIED"
        );
    }

    // A mismatched pin must stop verification before the damaged tree.
    std::fs::write(&paths.executable, b"bad").unwrap();
    assert!(verify(&paths, &manifest)
        .await
        .unwrap_err()
        .starts_with("CORE_ASSETS_UNVERIFIED"));
    std::fs::write(&paths.executable, b"exe").unwrap();
    std::fs::write(&paths.runtime_archive, vec![0; archive.len()]).unwrap();
    assert!(verify(&paths, &manifest)
        .await
        .unwrap_err()
        .starts_with("CORE_ASSETS_UNVERIFIED"));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn runtime_tree_rejects_modified_and_extra_dlls() {
    let root = std::env::temp_dir().join(format!(
        "core-tree-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let tree = root.join("runtime");
    std::fs::create_dir_all(&tree).unwrap();
    let archive = root.join("runtime.zip");
    let mut zip = zip::ZipWriter::new(File::create(&archive).unwrap());
    for (name, bytes) in [
        ("llama-server.exe", b"exe".as_slice()),
        ("engine.dll", b"dll".as_slice()),
    ] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
        std::fs::write(tree.join(name), bytes).unwrap();
    }
    zip.finish().unwrap();
    let inspect = || RuntimeTree::inspect(&archive, &tree);
    let verify_files = || inspect()?.verify();
    let dll = tree.join("engine.dll");
    let inspected = inspect().unwrap();
    std::fs::remove_file(&dll).unwrap();
    assert!(inspect().is_err());
    std::fs::write(&dll, b"truncated").unwrap();
    assert!(inspect().is_err());
    std::fs::write(&dll, b"dll").unwrap();
    assert!(verify_files().is_ok());
    std::fs::write(&dll, b"bad").unwrap();
    assert!(inspected.verify().is_err());
    assert!(inspect().is_ok());
    assert!(verify_files().is_err());
    std::fs::write(&dll, b"dll").unwrap();
    let inspected = inspect().unwrap();
    std::fs::write(tree.join("unexpected.dll"), b"bad").unwrap();
    assert!(inspect().is_err());
    assert!(inspected.verify().is_err());
    std::fs::remove_file(tree.join("unexpected.dll")).unwrap();
    let mut duplicate = zip::ZipWriter::new(File::create(&archive).unwrap());
    for name in ["engine.dll", "ENGINE.DLL"] {
        duplicate
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        duplicate.write_all(b"dll").unwrap();
    }
    duplicate.finish().unwrap();
    assert_eq!(verify_files().unwrap_err(), "CORE_ARCHIVE_UNSAFE_PATH");
    for name in ["/engine.dll", "C:engine.dll"] {
        let mut rooted = zip::ZipWriter::new(File::create(&archive).unwrap());
        rooted
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        rooted.write_all(b"dll").unwrap();
        rooted.finish().unwrap();
        assert_eq!(
            verify_files().unwrap_err(),
            "CORE_ARCHIVE_UNSAFE_PATH",
            "{name}"
        );
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn legacy_copy_is_verified_independent_and_preserves_source() {
    let root = std::env::temp_dir().join(format!(
        "core-copy-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&root).unwrap();
    let source = root.join("legacy.bin");
    let target = root.join("core").join("asset.bin");
    std::fs::write(&source, b"asset").unwrap();
    let hash = crate::sha256::encode_hex(&Sha256::digest(b"asset").into());
    crate::engine_import_sources::promote_import(&source, &target, 5, &hash, false)
        .await
        .unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), b"asset");
    std::fs::write(&source, b"other").unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), b"asset");
    let refused = root.join("refused.bin");
    assert!(
        crate::engine_import_sources::promote_import(&source, &refused, 5, &hash, false)
            .await
            .unwrap_err()
            .starts_with("CORE_IMPORT_CHANGED")
    );
    assert!(!refused.exists());
    std::fs::write(&refused, b"previous").unwrap();
    assert!(
        crate::engine_import_sources::promote_import(&source, &refused, 5, &hash, false)
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(&refused).unwrap(), b"previous");
    assert!(source.exists());
    std::fs::remove_dir_all(root).unwrap();
}
