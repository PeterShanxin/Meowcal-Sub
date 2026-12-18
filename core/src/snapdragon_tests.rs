use super::*;

#[test]
fn pinned_archives_produce_one_flat_runtime() {
    let mut files = std::collections::HashSet::new();
    for source in packages() {
        assert!(source.url.starts_with("https://github.com/"));
        assert!(source.size > 0 && source.sha256.len() == 64);
        for file in source.files {
            let name = Path::new(&file.name);
            assert_eq!(
                name.file_name().and_then(|p| p.to_str()),
                Some(file.name.as_str())
            );
            assert!(file.size > 0 && file.sha256.len() == 64);
            assert!(files.insert(file.name.to_ascii_lowercase()));
        }
    }
    for name in [
        "llama-server.exe",
        "ggml-hexagon.dll",
        "libggml-htp.cat",
        "libggml-htp-v73.so",
    ] {
        assert!(files.contains(name));
    }
}

#[test]
fn unsigned_neighbors_and_same_size_modifications_invalidate_the_worker() {
    let dir = std::env::temp_dir().join(format!(
        "meowcal-snapdragon-inventory-{}",
        std::process::id()
    ));
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("NOTICE.txt"), NOTICE).unwrap();
    let dll = dir.join("ggml.dll");
    fs::write(&dll, b"known").unwrap();
    let packages = [Package {
        url: String::new(),
        size: 0,
        sha256: String::new(),
        prefix: String::new(),
        files: vec![Member {
            name: "ggml.dll".into(),
            size: 5,
            sha256: crate::sha256::digest_file_hex(&dll).unwrap(),
        }],
    }];
    assert!(verified(&dir, &packages).unwrap());
    let extra = dir.join("ggml-new.dll");
    fs::write(&extra, b"extra").unwrap();
    assert!(!verified(&dir, &packages).unwrap());
    fs::remove_file(extra).unwrap();
    fs::write(&dll, b"other").unwrap();
    assert!(!verified(&dir, &packages).unwrap());
    fs::remove_file(dll).unwrap();
    assert!(!verified(&dir, &packages).unwrap());
    fs::remove_file(dir.join("NOTICE.txt")).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn a_complete_copy_from_the_previous_core_version_needs_no_download() {
    let base =
        std::env::temp_dir().join(format!("meowcal-snapdragon-sibling-{}", std::process::id()));
    let profile = base.join("sub1").join("production");
    // The updated Core has not created its partition yet.
    let root = profile.join("0.3.5").join("aarch64");
    let paths = HyMtInstallPaths {
        runtime_dir: root.join("runtime"),
        runtime_archive: root.join("runtime"),
        executable: root.join("runtime"),
        model_dir: root.join("models"),
        model: root.join("models"),
        root,
    };
    let packages = [Package {
        url: String::new(),
        size: 0,
        sha256: String::new(),
        prefix: String::new(),
        files: vec![Member {
            name: "llama-server.exe".into(),
            size: 5,
            sha256: String::new(),
        }],
    }];
    assert!(!copy_available(&paths, &packages));

    let copy = profile
        .join("0.3.4")
        .join("aarch64")
        .join("runtime")
        .join(DIRECTORY);
    fs::create_dir_all(&copy).unwrap();
    assert!(!copy_available(&paths, &packages));
    fs::write(copy.join("llama-server.exe"), b"part").unwrap();
    assert!(!copy_available(&paths, &packages));
    fs::write(copy.join("llama-server.exe"), b"whole").unwrap();
    assert!(copy_available(&paths, &packages));

    fs::remove_dir_all(base).unwrap();
}

#[test]
#[cfg(all(windows, target_arch = "aarch64"))]
#[ignore = "requires the qualified Snapdragon X1E80100 and 30.0.215.0 NPU driver"]
fn qualified_windows_device_reports_a_started_npu() {
    assert!(device::present());
}
