use super::tests::{fixture, Base};
use super::*;
use crate::engine_artifact_io::local_download_server;

#[test]
fn released_pack_mirrors_use_fixed_official_revisions() {
    for id in ["korean", "eslav", "cyrillic", "ta", "th"] {
        let pin = &lookup(id).unwrap().model;
        let url = pin.fallback_url.as_ref().unwrap();
        let prefix = format!(
            "https://www.modelscope.cn/models/PaddlePaddle/{id}_PP-OCRv5_mobile_rec_onnx/resolve/"
        );
        let revision = url
            .strip_prefix(&prefix)
            .unwrap()
            .strip_suffix("/inference.onnx")
            .unwrap();
        assert_eq!(revision.len(), 40);
        assert!(revision.bytes().all(|c| c.is_ascii_hexdigit()));
    }
}

#[tokio::test]
async fn mirror_never_resumes_a_partial_from_the_primary() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    let (primary, first) = local_download_server(vec![
        ("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "xx"),
        ("bytes=2-", "HTTP/1.1 403 Forbidden", ""),
    ]);
    let (mirror, second) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "model")]);
    pack.model.url = primary;
    pack.model.fallback_url = Some(mirror);
    let frames = std::sync::Mutex::new(Vec::new());
    storage::install(&pack, &root, &|msg| frames.lock().unwrap().push(msg))
        .await
        .unwrap();
    first.join().unwrap();
    second.join().unwrap();
    assert!(frames
        .lock()
        .unwrap()
        .contains(&"Recognition pack download trying another source.".into()));
    assert_eq!(pack.read_model(&root).unwrap(), b"model");
    assert!(!pack
        .work(&root)
        .unwrap()
        .join("download.download.part")
        .exists());
}

#[tokio::test]
async fn a_wrong_digest_from_both_sources_never_installs() {
    let base = Base::new();
    let root = base.partition("sub1", "1.0.0");
    let mut pack = fixture();
    let (primary, first) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "wrong")]);
    let (mirror, second) =
        local_download_server(vec![("", "HTTP/1.1 200 OK\r\ncontent-length: 5", "wrong")]);
    pack.model.url = primary;
    pack.model.fallback_url = Some(mirror);
    let error = storage::install(&pack, &root, &|_| {}).await.unwrap_err();
    first.join().unwrap();
    second.join().unwrap();
    assert!(error.starts_with("OCR_PACK_DAMAGED:"));
    assert!(!pack.installed(&root).unwrap());
}
