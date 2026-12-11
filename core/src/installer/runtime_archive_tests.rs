use super::*;
use sha2::{Digest, Sha256};

#[tokio::test]
async fn packaged_runtime_is_local_and_verified_before_replacing_the_cache() {
    let root = std::env::temp_dir().join(format!(
        "meowcal-bundled-runtime-{}-{:?}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&root).await.unwrap();
    let target = root.join("runtime.zip");
    let archive = DownloadArtifact {
        file_name: "runtime.zip".into(),
        url: "https://example.invalid/must-not-request".into(),
        fallback_url: None,
        size_bytes: 8,
        sha256: crate::sha256::encode_hex(&Sha256::digest(b"approved").into()),
        license_id: "test".into(),
    };
    fs::write(&target, b"old").await.unwrap();
    let error = prepare(&|_| {}, &archive, &target, Some(b"rejected"), false)
        .await
        .unwrap_err();
    assert!(error.starts_with("ENGINE_RUNTIME_INTEGRITY_MISMATCH"));
    assert_eq!(fs::read(&target).await.unwrap(), b"old");
    assert!(!target.with_extension("bundled.part").exists());
    prepare(&|_| {}, &archive, &target, Some(b"approved"), false)
        .await
        .unwrap();
    assert_eq!(fs::read(&target).await.unwrap(), b"approved");
    prepare(
        &|_| panic!("already verified archive should be reused"),
        &archive,
        &target,
        None,
        false,
    )
    .await
    .unwrap();
    fs::remove_dir_all(root).await.unwrap();
}
