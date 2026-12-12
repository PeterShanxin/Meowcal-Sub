use super::*;
use crate::ocr_packs::{self, lookup, tests::Base};
use serde_json::json;
use std::path::Path;
use std::time::Instant;

#[test]
fn pack_output_must_declare_the_dictionary_classes_before_inference() {
    use rten::Dimension::Fixed;
    let check = |shape: &[rten::Dimension]| pack::validate_classes(Some(shape), 525);
    assert!(check(&[Fixed(2), Fixed(100), Fixed(526)]).is_ok());
    for shape in [
        vec![Fixed(100), Fixed(526)],
        vec![Fixed(1), Fixed(99), Fixed(524)],
        vec![Fixed(1), Fixed(99), "classes".into()],
    ] {
        assert_eq!(check(&shape).unwrap_err().code, "OCR_PACK_CLASS_MISMATCH");
    }
    assert!(pack::validate_classes(None, 525).is_err());
    assert_eq!(CHARSET.lines().count(), 18708);
    assert_eq!(tests::engine().charset.len(), 18709);
    let model = &tests::engine().recognizer;
    let shape = model
        .node_info(model.output_ids()[0])
        .unwrap()
        .shape()
        .unwrap();
    pack::validate_classes(Some(&shape), 18709).unwrap();
}

#[test]
fn pack_preprocessing_bounds_each_crop_before_allocating_the_batch() {
    let crop = |width, height| Bgr {
        width,
        height,
        data: vec![255; width * height * 3],
    };
    let narrow = crop(10, 10);
    let fractional = crop(401, 50);
    let wide = crop(1000, 2);
    let batch = recognize::batch(&[&narrow, &fractional, &wide], true);
    assert_eq!(
        (batch.count, batch.width, batch.data.len()),
        (3, 3200, 3 * 3 * 48 * 3200)
    );
    let second = 3 * 48 * 3200;
    assert_eq!(&batch.data[second + 383..second + 386], &[1., 0., 0.]);
    assert_eq!(recognize::batch(&[&narrow], true).width, 320);
    assert_eq!(recognize::batch(&[&wide], false).width, 24000);
}

fn spike() -> &'static Path {
    Path::new(r"C:\tmp\ocr-spike")
}

fn seed_sibling(pack: &ocr_packs::Pack, source: &Path) {
    let models = spike()
        .join("models")
        .join(format!("{}_PP-OCRv5_mobile_rec", pack.id));
    let onnx = std::fs::read(models.join("inference.onnx")).unwrap();
    ocr_packs::tests::verify_yaml(pack, &models.join("inference.yml"));
    // The released 0.3.0 partition supplied the dictionary from its executable.
    ocr_packs::tests::seed_model_only(pack, source, &onnx);
    assert_eq!(pack.read_model(source).unwrap(), onnx);
}

async fn manage(
    method: &str,
    id: &str,
    root: &Path,
) -> Result<serde_json::Value, crate::protocol::Error> {
    let params = serde_json::from_value(json!({"id":id})).unwrap();
    ocr_packs::manage(method, params, root, &|_| {
        panic!("unexpected pack download")
    })
    .await
}

#[tokio::test]
#[ignore = "requires the pinned OCR spike models and frames"]
async fn real_pack_models_match_their_dictionaries() {
    let frames: Vec<Frame> =
        serde_json::from_slice(&std::fs::read(spike().join("frames.json")).unwrap()).unwrap();
    let base = Base::new();
    let source = base.partition("sub2", "1.0.0");
    let root = base.partition("sub1", "1.0.0");
    let mut engine = PpOcr::new().unwrap();
    engine.limit_threads(Some(2));
    for pin in ocr_packs::PACKS.iter() {
        seed_sibling(pin, &source);
        manage("ocrPackInstall", &pin.id, &root).await.unwrap();
        engine.select_pack(Some(&root), Some(&pin.id)).unwrap();
        let pack = engine.pack.as_ref().unwrap();
        let shape = engine
            .run(&pack.model, Tensor::zeros(&[2, 3, 48, 517]))
            .unwrap()
            .shape()
            .to_vec();
        assert_eq!(shape.len(), 3);
        assert_eq!(shape[0], 2);
        assert!(shape[1] > 0);
        assert_eq!(shape[2], pin.charset(&root).unwrap().len() + 1);
        let language = match pin.id.as_str() {
            "korean" => "ko",
            "eslav" => "ru",
            "cyrillic" => "kk",
            "devanagari" => "hi",
            "arabic" => "ar",
            id => id,
        };
        let mut samples = Vec::new();
        for frame in frames.iter().filter(|frame| frame.lang == language) {
            let bytes =
                std::fs::read(spike().join("frames").join(format!("{}.bgra", frame.id))).unwrap();
            let image = within_bounds(&Bgr::from_bgra(&bytes, 1280, 720));
            let crops: Vec<_> = engine
                .detect(&image)
                .unwrap()
                .iter()
                .map(|b| crop(&image, b))
                .collect();
            assert!(!crops.is_empty());
            if samples.is_empty() {
                engine.recognize(&crops).unwrap();
            }
            let start = Instant::now();
            engine.recognize(&crops).unwrap();
            samples.push(start.elapsed().as_secs_f64() * 1000.);
        }
        assert_eq!(samples.len(), 10);
        eprintln!("{} crop samples ms {samples:.3?}", pin.id);
    }
}

async fn reclaim(root: &Path) {
    let manifest = crate::engine_manifest::EngineManifest::shipped().unwrap();
    let runtime = manifest.runtime_for_current_arch().unwrap();
    let paths = crate::hy_mt_paths::HyMtInstallPaths::from_cache_root(root, &manifest, runtime);
    crate::storage_reclaim::reclaim(&paths, &manifest).await;
}

#[derive(serde::Deserialize)]
struct Frame {
    id: String,
    lang: String,
    truth: String,
}

#[tokio::test]
#[ignore = "requires the pinned Korean model and ten OCR spike frames"]
async fn real_pack_korean_survives_upgrades_and_rollback_and_reads_nine_frames() {
    let base = Base::new();
    let source = base.partition("sub2", "1.0.0");
    let [first, second, third] = ["1.0.0", "2.0.0", "3.0.0"].map(|v| base.partition("sub1", v));
    let pin = lookup("korean").unwrap();
    seed_sibling(pin, &source);
    manage("ocrPackInstall", "korean", &first).await.unwrap();
    manage("ocrPackRemove", "korean", &source).await.unwrap();
    // No OCR call in either upgrade. Reclaim also exercises the case where a
    // pack-only partition lacks a complete translation install for rollback.
    for next in [&second, &third] {
        reclaim(next).await;
        pin.read_model(next).unwrap();
        pin.charset(next).unwrap();
    }
    assert!(!first.exists() && !second.exists());
    let frames: Vec<Frame> =
        serde_json::from_slice(&std::fs::read(spike().join("frames.json")).unwrap()).unwrap();
    let mut engine = PpOcr::new().unwrap();
    engine.limit_threads(Some(2));
    engine.select_pack(Some(&third), Some("korean")).unwrap();
    let mut embedded = PpOcr::new().unwrap();
    embedded.limit_threads(Some(2));
    let mut times = [Vec::new(), Vec::new()];
    let mut exact = 0;
    let mut control = 0;
    let mut first_read = None;
    for frame in frames.iter().filter(|f| f.lang == "ko") {
        let bytes =
            std::fs::read(spike().join("frames").join(format!("{}.bgra", frame.id))).unwrap();
        let bounded = within_bounds(&Bgr::from_bgra(&bytes, 1280, 720));
        let crops: Vec<_> = engine
            .detect(&bounded)
            .unwrap()
            .iter()
            .map(|b| crop(&bounded, b))
            .collect();
        assert_eq!(crops.len(), 1);
        if first_read.is_none() {
            engine.recognize(&crops).unwrap();
            embedded.recognize(&crops).unwrap();
        }
        for (i, reader) in [&engine, &embedded].into_iter().enumerate() {
            let start = Instant::now();
            reader.recognize(&crops).unwrap();
            times[i].push(start.elapsed().as_secs_f64() * 1000.);
        }
        let text = engine.recognize_bgra(&bytes, 1280, 720).unwrap().text;
        exact += usize::from(text == frame.truth);
        control +=
            usize::from(embedded.recognize_bgra(&bytes, 1280, 720).unwrap().text == frame.truth);
        if first_read.is_none() {
            first_read = Some((bytes, text));
        }
    }
    assert_eq!(times[0].len(), 10);
    for (name, t) in ["korean", "embedded"].into_iter().zip(&mut times) {
        t.sort_by(f64::total_cmp);
        eprintln!(
            "{name} 2-thread crop median {:.2} ms, nearest-rank p95 {:.2} ms",
            (t[4] + t[5]) / 2.,
            t[9]
        );
    }
    eprintln!("Korean exact {exact}/10, embedded exact {control}/10");
    assert!(exact >= 9);
    assert_eq!(
        manage("ocrPackRemove", "korean", &third)
            .await
            .unwrap_err()
            .code,
        "OCR_PACK_IN_USE"
    );
    drop(engine);
    ocr_packs::prepare(&second).await.unwrap();
    let mut rollback = PpOcr::new().unwrap();
    rollback.limit_threads(Some(2));
    rollback.select_pack(Some(&second), Some("korean")).unwrap();
    let (bytes, text) = first_read.unwrap();
    assert_eq!(
        rollback.recognize_bgra(&bytes, 1280, 720).unwrap().text,
        text
    );
    rollback.select_pack(Some(&second), None).unwrap();
    assert_eq!(
        rollback.recognize_bgra(&bytes, 1280, 720).unwrap().text,
        embedded.recognize_bgra(&bytes, 1280, 720).unwrap().text
    );
    manage("ocrPackRemove", "korean", &second).await.unwrap();
}

#[tokio::test]
#[ignore = "requires the pinned Korean model and an OCR spike frame"]
async fn real_pack_api_holds_the_active_reader_until_switch() {
    use crate::{
        protocol::{Request, CORE_VERSION},
        service::Service,
    };
    let base = Base::new();
    let source = base.partition("sub2", CORE_VERSION);
    seed_sibling(lookup("korean").unwrap(), &source);
    let mut reader = Service::default();
    let mut manager = Service::default();
    let req = |method: &str, params: serde_json::Value| {
        serde_json::from_value::<Request>(json!({"api":1,"id":1,"method":method,"params":params}))
            .unwrap()
    };
    let offline = |message: String| assert!(!message.starts_with("Recognition pack"), "{message}");
    for service in [&mut reader, &mut manager] {
        let hello = json!({
            "client": "sub1", "profile": "development",
            "expectedVersion": CORE_VERSION, "storageRoot": base.0
        });
        service.handle(req("hello", hello), &offline).await.unwrap();
    }
    manager
        .handle(req("ocrPackInstall", json!({"id":"korean"})), &offline)
        .await
        .unwrap();
    reader
        .handle(
            req(
                "ocrInitialize",
                json!({"engine":"ppOcrV6","recognizer":"korean","maxThreads":2}),
            ),
            &offline,
        )
        .await
        .unwrap();
    let frames: Vec<Frame> =
        serde_json::from_slice(&std::fs::read(spike().join("frames.json")).unwrap()).unwrap();
    let frame = frames.iter().find(|f| f.lang == "ko").unwrap();
    let mut request = req(
        "ocrRecognizeBgra",
        json!({"width":1280,"height":720,"stride":5120,"timeoutMs":3000,"engine":"ppOcrV6","recognizer":"korean","maxThreads":2}),
    );
    request.payload =
        std::fs::read(spike().join("frames").join(format!("{}.bgra", frame.id))).unwrap();
    request.payload_bytes = request.payload.len() as u64;
    assert_eq!(
        reader.handle(request, &offline).await.unwrap()["text"],
        frame.truth
    );
    let remove = || req("ocrPackRemove", json!({"id":"korean"}));
    assert_eq!(
        manager.handle(remove(), &offline).await.unwrap_err().code,
        "OCR_PACK_IN_USE"
    );
    reader
        .handle(
            req("ocrInitialize", json!({"engine":"ppOcrV6","maxThreads":2})),
            &offline,
        )
        .await
        .unwrap();
    manager.handle(remove(), &offline).await.unwrap();
    let result = manager
        .handle(req("languages", json!({})), &offline)
        .await
        .unwrap();
    assert!(result["packs"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p["installed"] == false));
}
