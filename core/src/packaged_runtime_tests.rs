use super::*;
use crate::engine_manifest::Architecture;

struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn folder(label: &str) -> Folder {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let name = format!("core-packaged-{label}-{}-{nanos}", std::process::id());
    Folder(std::env::temp_dir().join(name))
}

#[test]
fn shipped_pins_hold_each_runtime_with_its_manifest_executable() {
    let pins: Pins = serde_json::from_str(PINS).unwrap();
    let manifest = EngineManifest::shipped().unwrap();
    assert_eq!(pins.len(), manifest.runtimes.len());
    for architecture in [Architecture::Aarch64, Architecture::X86_64] {
        let runtime = manifest.runtime_for(architecture).unwrap();
        let files = &pins[&runtime.id];
        let names: std::collections::HashSet<_> = files.iter().map(|file| &file.name).collect();
        assert_eq!(names.len(), files.len());
        for file in files {
            let plain = Path::new(&file.name)
                .file_name()
                .and_then(|name| name.to_str());
            assert_eq!(plain, Some(file.name.as_str()));
            assert!(file.size_bytes > 0 && file.sha256.len() == 64);
        }
        let executable = files
            .iter()
            .find(|file| file.name == runtime.executable.relative_path)
            .unwrap();
        assert_eq!(executable.size_bytes, runtime.executable.size_bytes);
        assert_eq!(executable.sha256, runtime.executable.sha256);
    }
}

#[test]
fn a_package_folder_is_used_only_with_exactly_its_pinned_files() {
    let program = folder("members");
    let manifest = EngineManifest::shipped().unwrap();
    let id = manifest.runtime_for_current_arch().unwrap().id.clone();
    let pinned = |name: &str, bytes: &[u8]| PinnedFile {
        name: name.into(),
        size_bytes: bytes.len() as u64,
        sha256: crate::sha256::encode_hex(&crate::sha256::digest_reader(&mut &bytes[..]).unwrap()),
    };
    let files = vec![
        pinned("llama-server.exe", b"exe"),
        pinned("engine.dll", b"dll"),
    ];
    let pins = || Pins::from([(id.clone(), files.clone())]);
    assert!(locate(&program.0, &manifest, &mut pins()).is_none());

    let directory = program.0.join("runtime").join(&id);
    std::fs::create_dir_all(&directory).unwrap();
    let dll = directory.join("engine.dll");
    std::fs::write(directory.join("llama-server.exe"), b"exe").unwrap();
    std::fs::write(&dll, b"dll").unwrap();
    // A package built for another Core release has no pins here.
    assert!(locate(&program.0, &manifest, &mut Pins::new()).is_none());
    let packaged = locate(&program.0, &manifest, &mut pins()).unwrap();
    assert_eq!(packaged.id(), id);
    assert_eq!(packaged.executable, directory.join("llama-server.exe"));
    packaged.verify().unwrap();

    let refused = |packaged: &PackagedRuntime| {
        let error = packaged.verify().unwrap_err();
        assert!(error.starts_with("CORE_PROGRAM_PACKAGED:"), "{error}");
    };
    std::fs::write(&dll, b"bad").unwrap();
    packaged.check_members().unwrap();
    refused(&packaged);
    std::fs::remove_file(&dll).unwrap();
    refused(&packaged);
    std::fs::write(&dll, b"dll").unwrap();
    let extra = directory.join("extra.dll");
    std::fs::write(&extra, b"dll").unwrap();
    refused(&packaged);
    std::fs::remove_file(&extra).unwrap();
    packaged.verify().unwrap();
}
