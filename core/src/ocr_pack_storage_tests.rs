use super::*;
use crate::engine_artifact_io::local_download_server;
use crate::sha256::{digest_reader, encode_hex};
use std::{fs, time::SystemTime};

pub(crate) struct Base(pub(crate) PathBuf);

impl Base {
    pub(crate) fn new() -> Self {
        // Parallel tests can read the same clock value on Windows; the
        // counter keeps every base distinct within this process.
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        Self(std::env::temp_dir().join(format!(
            "core-packs-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        )))
    }
    pub(crate) fn partition(&self, client: &str, version: &str) -> PathBuf {
        self.0
            .join(client)
            .join("development")
            .join(version)
            .join(std::env::consts::ARCH)
    }
}

impl Drop for Base {
    fn drop(&mut self) {
        if self.0.exists() {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }
}

pub(super) fn fixture() -> Pack {
    let mut pack = lookup("korean").unwrap().clone();
    pack.model.size = 5;
    pack.model.fallback_url = None;
    pack.model.sha256 = encode_hex(&digest_reader(&mut b"model".as_slice()).unwrap());
    pack.model.url = "http://127.0.0.1:0/no-download".into();
    pack
}
pub(crate) fn seed(pack: &Pack, root: &Path, body: &[u8]) {
    seed_model_only(pack, root, body);
    fs::write(
        pack.dictionary_path(root).unwrap(),
        pack.embedded_dictionary().unwrap(),
    )
    .unwrap();
}
pub(crate) fn seed_model_only(pack: &Pack, root: &Path, model: &[u8]) {
    fs::create_dir_all(pack.slot(root)).unwrap();
    fs::write(pack.slot(root).join("model.onnx"), model).unwrap();
}

pub(crate) fn verify_yaml(pack: &Pack, path: &Path) {
    let source = &pack.dictionary.source;
    assert_eq!(fs::metadata(path).unwrap().len(), source.size);
    assert_eq!(crate::sha256::digest_file_hex(path).unwrap(), source.sha256);
}
fn offline(_: String) {
    panic!("unexpected network transfer");
}

#[tokio::test]
async fn digest_mismatch_refuses_promotion() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    let (url, server) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "wrong")]);
    pack.model.url = url;
    let err = storage::install(&pack, &root, &|_| {}).await.unwrap_err();
    server.join().unwrap();
    assert!(err.starts_with("OCR_PACK_DAMAGED:"));
    assert!(!pack.installed(&root).unwrap());
}

#[tokio::test]
async fn interrupted_install_stays_uninstalled_and_resumes() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    let (url, server) = local_download_server(vec![
        ("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "mo"),
        ("bytes=2-", "HTTP/1.1 404 Not Found", ""),
    ]);
    pack.model.url = url;
    assert!(storage::install(&pack, &root, &|_| {}).await.is_err());
    server.join().unwrap();
    assert!(!pack.installed(&root).unwrap());
    assert_eq!(
        fs::read(pack.work(&root).unwrap().join("download.download.part")).unwrap(),
        b"mo"
    );
    assert_eq!(storage::repair(&pack, &root).await.unwrap(), None);
    let (url, server) = local_download_server(vec![(
        "bytes=2-",
        "HTTP/1.1 206 Partial Content\r\ncontent-length: 3\r\ncontent-range: bytes 2-4/5",
        "del",
    )]);
    pack.model.url = url;
    let frames = std::sync::Mutex::new(Vec::new());
    storage::install(&pack, &root, &|msg| frames.lock().unwrap().push(msg))
        .await
        .unwrap();
    server.join().unwrap();
    assert!(frames
        .lock()
        .unwrap()
        .contains(&"Recognition pack: 100%".into()));
    assert_eq!(pack.read_model(&root).unwrap(), b"model");
}

#[tokio::test]
async fn repair_reports_damage_until_an_explicit_install() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    assert_eq!(storage::repair(&pack, &root).await.unwrap(), None);
    seed(&pack, &root, b"wrong");
    // Repair must not contact even a loopback endpoint. Only install may do so.
    assert_eq!(
        storage::repair(&pack, &root).await.unwrap(),
        Some("needsDownload")
    );
    let (url, server) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "model")]);
    pack.model.url = url;
    storage::install(&pack, &root, &|_| {}).await.unwrap();
    server.join().unwrap();
    assert_eq!(
        storage::repair(&pack, &root).await.unwrap(),
        Some("healthy")
    );
    fs::remove_file(pack.dictionary_path(&root).unwrap()).unwrap();
    assert!(pack.installed(&root).unwrap());
    let error = Error::from(pack.charset(&root).unwrap_err());
    assert_eq!(error.code, "OCR_PACK_DAMAGED");
    assert_eq!(
        storage::repair(&pack, &root).await.unwrap(),
        Some("restored")
    );
    fs::remove_file(pack.slot(&root).join("model.onnx")).unwrap();
    assert_eq!(
        storage::repair(&pack, &root).await.unwrap(),
        Some("needsDownload")
    );
}

#[tokio::test]
async fn sibling_link_and_verified_copy_preserve_the_pinned_bytes() {
    let base = Base::new();
    let first = base.partition("sub1", "1.0.0");
    let second = base.partition("sub2", "2.0.0");
    let pack = fixture();
    seed(&pack, &first, b"model");
    storage::install(&pack, &second, &offline).await.unwrap();
    let source = pack.slot(&first).join("model.onnx");
    let linked = pack.slot(&second).join("model.onnx");
    assert!(crate::storage_reclaim::same_file(&source, &linked).unwrap());
    let third = base.partition("sub1", "3.0.0");
    let staging = pack.work(&third).unwrap().join("import.onnx");
    // Force the same failure a volume without hard links returns by occupying
    // the staging name with an independent file.
    fs::create_dir_all(staging.parent().unwrap()).unwrap();
    fs::write(staging.with_extension("import-part"), b"").unwrap();
    let linked = crate::engine_import_sources::link_candidate(&source, &staging).await;
    assert!(!linked);
    import::finish_import(&pack, &third, &first, &staging, linked)
        .await
        .unwrap();
    assert!(
        !crate::storage_reclaim::same_file(&source, &pack.slot(&third).join("model.onnx")).unwrap()
    );
    assert_eq!(pack.read_model(&third).unwrap(), b"model");
    fs::write(&source, b"wrong").unwrap();
    assert!(
        import::finish_import(&pack, &third, &first, &staging, false)
            .await
            .is_err()
    );
    assert_eq!(pack.read_model(&third).unwrap(), b"model");
    fs::write(&source, b"model").unwrap();
    fs::remove_file(pack.slot(&third).join("model.onnx")).unwrap();
    assert_eq!(
        storage::repair(&pack, &third).await.unwrap(),
        Some("restored")
    );
}

#[tokio::test]
async fn dictionary_repair_keeps_the_verified_model_and_replaces_only_the_local_link() {
    let base = Base::new();
    let source = base.partition("sub1", "1.0.0");
    let root = base.partition("sub2", "1.0.0");
    let pack = fixture();
    seed(&pack, &source, b"model");
    storage::install(&pack, &root, &offline).await.unwrap();
    let dictionary = pack.dictionary_path(&root).unwrap();
    let original = fs::read(&dictionary).unwrap();
    fs::write(&dictionary, vec![0; original.len()]).unwrap();
    assert!(pack
        .charset(&root)
        .unwrap_err()
        .starts_with("OCR_PACK_DAMAGED"));
    assert_eq!(
        storage::repair(&pack, &root).await.unwrap(),
        Some("restored")
    );
    assert_eq!(fs::read(dictionary).unwrap(), original);
    assert!(pack.charset(&source).is_err());
    assert!(crate::storage_reclaim::same_file(
        &pack.slot(&source).join("model.onnx"),
        &pack.slot(&root).join("model.onnx")
    )
    .unwrap());
}

#[tokio::test]
async fn an_invalid_dictionary_pin_refuses_pair_promotion() {
    let base = Base::new();
    let source = base.partition("sub2", "1.0.0");
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    seed(&pack, &source, b"model");
    pack.dictionary.sha256 = "0".repeat(64);
    assert!(storage::install(&pack, &root, &offline)
        .await
        .unwrap_err()
        .starts_with("OCR_PACK_DAMAGED"));
    assert!(!pack.installed(&root).unwrap());
}

#[tokio::test]
async fn upgrades_copy_the_whole_pinned_set_and_preserve_removal() {
    let base = Base::new();
    let roots = ["1.0.0", "2.0.0", "3.0.0", "4.0.0"].map(|v| base.partition("sub1", v));
    let one = fixture();
    let mut two = one.clone();
    two.id = "ta".into();
    two.dictionary = lookup("ta").unwrap().dictionary.clone();
    let packs = [one, two];
    for p in &packs {
        let mut downloading = p.clone();
        let (url, server) =
            local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "model")]);
        downloading.model.url = url;
        storage::install(&downloading, &roots[0], &|_| {})
            .await
            .unwrap();
        server.join().unwrap();
    }
    import::snapshot(&roots[0], &packs, true).await.unwrap();
    for next in &roots[1..3] {
        import::carry_forward(next, &packs).await.unwrap();
    }
    for root in [&roots[2], &roots[1]] {
        for p in &packs {
            assert_eq!(p.read_model(root).unwrap(), b"model");
            let dictionary = p.slot(root).join("dictionary.json");
            assert_eq!(
                crate::sha256::digest_file_hex(&dictionary).unwrap(),
                p.dictionary.sha256
            );
            assert!(crate::storage_reclaim::same_file(
                &p.slot(&roots[0]).join("dictionary.json"),
                &dictionary
            )
            .unwrap());
        }
    }
    storage::remove(&packs[0], &roots[2]).await.unwrap();
    import::carry_forward(&roots[2], &packs).await.unwrap();
    import::carry_forward(&roots[3], &packs).await.unwrap();
    assert!(!packs[0].installed(&roots[3]).unwrap());
    assert!(packs[1].valid(&roots[3]).await.unwrap());
    let store = Base::new();
    assert!(
        !storage::restore_local(&packs[1], &store.partition("sub1", "4.0.0"))
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn remove_refuses_a_leased_pack_and_leaves_its_sibling_available() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let sibling = base.partition("sub2", "1.0.0");
    let pack = fixture();
    seed(&pack, &sibling, b"model");
    storage::install(&pack, &root, &offline).await.unwrap();
    let reader = PackLease::acquire(&pack, &root, false).unwrap();
    assert!(storage::remove(&pack, &root)
        .await
        .unwrap_err()
        .starts_with("OCR_PACK_IN_USE"));
    drop(reader);
    storage::remove(&pack, &root).await.unwrap();
    assert!(!pack.installed(&root).unwrap());
    assert!(pack.valid(&sibling).await.unwrap());
}

#[tokio::test]
async fn pending_import_without_a_source_still_backfills_a_model_only_pack() {
    let base = Base::new();
    let root = base.partition("sub1", "0.3.0");
    let packs = [lookup("ta").unwrap().clone(), fixture()];
    let [pending, legacy] = &packs;
    seed_model_only(legacy, &root, b"model");
    import::snapshot(&root, &packs, true).await.unwrap();
    let markers = root.join("ocr-packs/.carry");
    fs::File::create_new(markers.join(pending.identity_name())).unwrap();

    let error = import::prepare_packs(&root, &packs).await.unwrap_err();
    assert!(error.contains("no verified local copy"));
    assert!(pending.pending(&root).unwrap());
    assert!(legacy.valid(&root).await.unwrap());
}

#[tokio::test]
async fn interrupted_carry_keeps_previous_partition_and_can_be_repaired() {
    let base = Base::new();
    let previous = base.partition("sub1", "1.0.0");
    let current = base.partition("sub1", "2.0.0");
    let pack = fixture();
    let pins = std::slice::from_ref(&pack);
    import::snapshot(&previous, pins, true).await.unwrap();
    seed(&pack, &previous, b"wrong");
    assert!(import::carry_forward(&current, pins).await.is_err());
    assert!(pack.pending(&current).unwrap());
    assert!(!pack.installed(&current).unwrap());
    let mut local = pack.clone();
    let (url, server) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "model")]);
    local.model.url = url;
    assert_eq!(
        storage::repair(&local, &current).await.unwrap(),
        Some("needsDownload")
    );
    storage::install(&local, &current, &|_| {}).await.unwrap();
    server.join().unwrap();
    import::carry_forward(&current, pins).await.unwrap();
    assert!(!pack.pending(&current).unwrap());
    assert!(pack.valid(&current).await.unwrap());
    assert!(!pack.valid(&previous).await.unwrap());
}

#[tokio::test]
async fn reclaim_preserves_an_unverified_previous_pack() {
    let base = Base::new();
    let previous = base.partition("sub1", "1.0.0");
    let current = base.partition("sub1", "2.0.0");
    let korean = lookup("korean").unwrap();
    import::snapshot(&previous, &PACKS, true).await.unwrap();
    seed(korean, &previous, b"damaged");
    let manifest = crate::engine_manifest::EngineManifest::shipped().unwrap();
    let paths = crate::hy_mt_paths::HyMtInstallPaths::from_cache_root(
        &current,
        &manifest,
        manifest.runtime_for_current_arch().unwrap(),
    );
    crate::storage_reclaim::reclaim(&paths, &manifest).await;
    assert!(korean.installed(&previous).unwrap());
    assert!(korean.pending(&current).unwrap());
    assert!(!korean.installed(&current).unwrap());
    storage::remove(korean, &current).await.unwrap();
    crate::storage_reclaim::reclaim(&paths, &manifest).await;
    assert!(!previous.exists());
}

#[tokio::test]
async fn a_retained_reader_leaves_translation_writes_free_and_blocks_reclaim() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let pack = fixture();
    seed(&pack, &root, b"model");
    let reader = PackLease::acquire(&pack, &root, false).unwrap();

    // Install and repair take the partition exclusively in the same process.
    let writer = crate::storage::Lease::acquire(&root, true, std::time::Duration::ZERO)
        .await
        .unwrap();
    // Reclaim holds the partition exclusively and must see the reader.
    assert!(super::readers_busy(&root).unwrap());
    // No new reader starts while the partition is held exclusively.
    assert!(PackLease::acquire(&pack, &root, false)
        .err()
        .unwrap()
        .starts_with("CORE_ASSETS_BUSY"));
    drop(writer);
    drop(reader);
    assert!(!super::readers_busy(&root).unwrap());
}
