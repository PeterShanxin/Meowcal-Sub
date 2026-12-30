//! One first setup on its own storage folder, manifest and download server.
use crate::server::{Reply, Server};
use meowcal_core::sha256::{digest_reader, encode_hex};
use meowcal_core::storage::resolve_root;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

pub const PRIMARY: &str = "/primary/model.gguf";
pub const MIRROR: &str = "/mirror/model.gguf";
/// Below twice Core's speed sample, so Core starts with the primary source.
pub const MODEL_BYTES: usize = 256 * 1024;
/// Large enough for Core to sample both sources and choose one.
pub const SAMPLED_MODEL_BYTES: usize = 4 * 1024 * 1024;
const MODEL_FILE: &str = "drill-model.gguf";
const LIBRARY: &str = "openmp.dll";

static ENGINE: LazyLock<Vec<u8>> =
    LazyLock::new(|| std::fs::read(env!("CARGO_BIN_EXE_setup-drill-engine")).unwrap());

fn sha256(mut bytes: &[u8]) -> String {
    encode_hex(&digest_reader(&mut bytes).unwrap())
}

fn model(bytes: usize) -> Arc<Vec<u8>> {
    Arc::new((0..bytes).map(|index| (index % 251) as u8).collect())
}

pub struct Drill {
    folder: PathBuf,
    model: Arc<Vec<u8>>,
    pub server: Server,
    manifest: Value,
    /// Set when Core runs from a package that carries its engine.
    package: Option<PathBuf>,
}

impl Drill {
    /// Both model sources, each with its script.
    pub fn new(label: &str, primary: &[Reply], mirror: &[Reply]) -> Self {
        Self::with_model(label, MODEL_BYTES, primary, mirror)
    }

    pub fn sampled(label: &str, primary: &[Reply], mirror: &[Reply]) -> Self {
        Self::with_model(label, SAMPLED_MODEL_BYTES, primary, mirror)
    }

    pub fn with_model(label: &str, bytes: usize, primary: &[Reply], mirror: &[Reply]) -> Self {
        let folder = std::env::temp_dir().join(format!(
            "meowcal-drill-{label}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&folder).unwrap();
        let server = Server::start();
        let mut manifest: Value =
            serde_json::from_str(include_str!("../../config/engine-manifest.v1.json")).unwrap();
        let model = model(bytes);
        let artifact = &mut manifest["model"]["artifact"];
        artifact["fileName"] = json!(MODEL_FILE);
        artifact["url"] = json!(server.route(PRIMARY, &model, primary));
        artifact["fallbackUrl"] = json!(server.route(MIRROR, &model, mirror));
        artifact["sizeBytes"] = json!(model.len());
        artifact["sha256"] = json!(sha256(&model));
        for (index, architecture) in ["aarch64", "x86_64"].into_iter().enumerate() {
            manifest["runtimes"][index] = json!({
                "id": "drill", "architecture": architecture, "acceleration": "cpu",
                "gpuLayers": 0, "installDirectory": "drill",
                "archive": {"fileName": "drill.zip", "licenseIds": ["test"]},
                "executable": {"relativePath": "llama-server.exe",
                    "sizeBytes": ENGINE.len(), "sha256": sha256(&ENGINE)},
            });
        }
        manifest["requirements"] = json!({
            "minimumWindowsBuild": 0, "minimumRamBytes": 0, "minimumFreeDiskBytes": 0});
        manifest["launch"]["preferredPort"] = json!(unused_port());
        let mut drill = Self {
            folder,
            model,
            server,
            manifest,
            package: None,
        };
        drill.bundle_library(b"library");
        drill
    }

    /// Builds the archive that Core embeds: the engine and one library.
    pub fn bundle_library(&mut self, library: &[u8]) {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, bytes) in [("llama-server.exe", ENGINE.as_slice()), (LIBRARY, library)] {
            zip.start_file(name, options).unwrap();
            zip.write_all(bytes).unwrap();
        }
        let archive = zip.finish().unwrap().into_inner();
        self.put(&self.bundled_runtime(), &archive);
        for runtime in self.manifest["runtimes"].as_array_mut().unwrap() {
            runtime["archive"]["sizeBytes"] = json!(archive.len());
            runtime["archive"]["sha256"] = json!(sha256(&archive));
        }
    }

    fn bundled_runtime(&self) -> PathBuf {
        self.folder.join("bundled-runtime.zip")
    }

    pub fn installed_library(&self) -> PathBuf {
        self.root().join("runtime").join("drill").join(LIBRARY)
    }

    /// Replaces both scripts, as when the network or a source changes.
    pub fn sources(&self, primary: &[Reply], mirror: &[Reply]) {
        self.server.route(PRIMARY, &self.model, primary);
        self.server.route(MIRROR, &self.model, mirror);
    }

    pub fn model(&self) -> &[u8] {
        &self.model
    }

    pub fn shared_model(&self) -> Arc<Vec<u8>> {
        Arc::clone(&self.model)
    }

    pub fn installed_model(&self) -> PathBuf {
        self.model_folder().join(MODEL_FILE)
    }

    pub fn set_model_url(&mut self, source: &str, url: String) {
        self.manifest["model"]["artifact"][source] = json!(url);
    }

    pub fn require_free_disk(&mut self, bytes: u64) {
        self.manifest["requirements"]["minimumFreeDiskBytes"] = json!(bytes);
    }

    pub fn engine_mode(&self, mode: &str) {
        std::fs::write(self.folder.join("engine-mode"), mode).unwrap();
    }

    pub fn storage(&self) -> PathBuf {
        self.folder.join("storage")
    }

    pub fn root(&self) -> PathBuf {
        resolve_root("sub1", "production", Some(&self.storage())).unwrap()
    }

    pub fn model_folder(&self) -> PathBuf {
        let directory = self.manifest["model"]["installDirectory"].as_str().unwrap();
        self.root().join("models").join(directory)
    }

    /// Core's resumable file for the primary source.
    pub fn primary_partial(&self) -> PathBuf {
        self.model_folder()
            .join(format!("{MODEL_FILE}.download.part"))
    }

    pub fn put(&self, path: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    pub fn core(&self) -> Core {
        let manifest = self.folder.join("manifest.json");
        std::fs::write(&manifest, self.manifest.to_string()).unwrap();
        let mut command = match &self.package {
            Some(package) => {
                let mut command = Command::new(package.join("meowcal-core.exe"));
                command.env(
                    "MEOWCAL_DRILL_PACKAGED_RUNTIMES",
                    package.join("files.json"),
                );
                command
            }
            None => Command::new(env!("CARGO_BIN_EXE_meowcal-core")),
        };
        command
            .env("MEOWCAL_DRILL_MANIFEST", manifest)
            .env("MEOWCAL_DRILL_BUNDLED_RUNTIME", self.bundled_runtime())
            .env("MEOWCAL_DRILL_ENGINE", self.folder.join("engine-mode"));
        Core::start(command, &self.storage())
    }

    /// Runs Core from a package folder that carries the engine, and returns
    /// the packaged engine's path.
    pub fn package_engine(&mut self) -> PathBuf {
        let package = self.folder.join("package");
        let engine = package
            .join("runtime")
            .join("drill")
            .join("llama-server.exe");
        std::fs::create_dir_all(engine.parent().unwrap()).unwrap();
        // A copy keeps the executable bit on the development hosts that need it.
        std::fs::copy(env!("CARGO_BIN_EXE_setup-drill-engine"), &engine).unwrap();
        std::fs::copy(
            env!("CARGO_BIN_EXE_meowcal-core"),
            package.join("meowcal-core.exe"),
        )
        .unwrap();
        let files = json!({"drill": [{"name": "llama-server.exe",
            "sizeBytes": ENGINE.len(), "sha256": sha256(&ENGINE)}]});
        self.put(&package.join("files.json"), files.to_string().as_bytes());
        self.package = Some(package);
        engine
    }

    pub fn install(&self) -> Outcome {
        self.core().install()
    }
}

impl Drop for Drill {
    fn drop(&mut self) {
        // A failed drill keeps no files either; its progress is in the panic.
        for _ in 0..50 {
            if std::fs::remove_dir_all(&self.folder).is_ok() || !self.folder.exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

pub fn unused_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

#[derive(Debug)]
pub struct Outcome {
    pub result: Result<Value, String>,
    pub progress: Vec<String>,
    pub took: Duration,
}

impl Outcome {
    #[track_caller]
    pub fn installed(self) -> Self {
        assert!(
            matches!(&self.result, Ok(status) if status["installed"] == true),
            "setup should have finished: {self:#?}"
        );
        self
    }

    /// The error message, which must start with its stable code.
    #[track_caller]
    pub fn failed(&self, code: &str) -> &str {
        match &self.result {
            Err(message) if message.split(':').next() == Some(code) => message,
            _ => panic!("setup should have failed with {code}: {self:#?}"),
        }
    }

    pub fn said(&self, line: &str) -> bool {
        self.progress.iter().any(|said| said == line)
    }
}

/// The real Core process, driven over its pipe the way the app drives it.
pub struct Core {
    child: Arc<Mutex<Child>>,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
}

impl Core {
    fn start(mut command: Command, storage: &Path) -> Self {
        for proxy in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
            command.env_remove(proxy).env_remove(proxy.to_lowercase());
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let input = child.stdin.take();
        let output = BufReader::new(child.stdout.take().unwrap());
        let mut core = Self {
            child: Arc::new(Mutex::new(child)),
            input,
            output,
        };
        core.send(
            "hello",
            // `forceCpu`: the drill must not depend on this machine's GPU, nor
            // download the real Snapdragon files.
            json!({"client": "sub1", "profile": "production", "storageRoot": storage,
                "forceCpu": true,
                "expectedVersion": env!("CARGO_PKG_VERSION")}),
        );
        let hello = core.read().expect("Core should answer hello");
        assert!(hello.get("error").is_none(), "{hello}");
        core
    }

    fn send(&mut self, method: &str, params: Value) {
        let request = json!({"id": 1, "api": 1, "method": method, "params": params});
        let input = self.input.as_mut().unwrap();
        writeln!(input, "{request}").unwrap();
        input.flush().unwrap();
    }

    fn read(&mut self) -> Option<Value> {
        let mut line = String::new();
        match self.output.read_line(&mut line) {
            Ok(0) | Err(_) => None,
            Ok(_) => Some(serde_json::from_str(&line).unwrap()),
        }
    }

    pub fn install(&mut self) -> Outcome {
        self.install_until(|_| false)
    }

    /// Runs setup until it answers or `stop` accepts a progress line, which
    /// leaves the request running. A setup that hangs ends as a closed pipe.
    pub fn install_until(&mut self, stop: impl Fn(&str) -> bool) -> Outcome {
        self.send("install", json!({}));
        self.follow(stop)
    }

    pub fn status(&mut self) -> Value {
        self.send("status", json!({}));
        self.follow(|_| false).result.unwrap()
    }

    /// Starts the installed engine, as when the app begins a session.
    pub fn ready(&mut self) -> Outcome {
        self.send("ready", json!({}));
        self.follow(|_| false)
    }

    /// Follows a setup that `install_until` left running.
    #[cfg(windows)]
    pub fn finish(&mut self) -> Outcome {
        self.follow(|_| false)
    }

    fn follow(&mut self, stop: impl Fn(&str) -> bool) -> Outcome {
        const LIMIT: Duration = Duration::from_secs(45);
        let started = Instant::now();
        let (done, watch) = std::sync::mpsc::channel::<()>();
        let child = Arc::clone(&self.child);
        let watchdog = std::thread::spawn(move || {
            if watch.recv_timeout(LIMIT) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                let _ = child.lock().unwrap().kill();
            }
        });
        let mut progress = Vec::new();
        let result = loop {
            let Some(frame) = self.read() else {
                break Err("DRILL_CORE_CLOSED: Core closed its output".into());
            };
            if let Some(line) = frame["message"].as_str() {
                if stop(line) {
                    break Err("DRILL_STOPPED: setup still runs".into());
                }
                if !meowcal_core::protocol::has_install_transfer(line) {
                    progress.push(line.to_owned());
                }
            } else if let Some(error) = frame.get("error") {
                break Err(error["message"].as_str().unwrap().to_owned());
            } else {
                break Ok(frame["result"].clone());
            }
        };
        drop(done);
        watchdog.join().unwrap();
        Outcome {
            result,
            progress,
            took: started.elapsed(),
        }
    }

    /// The process dies without cleaning up, as in Task Manager or a crash.
    pub fn kill(self) {
        drop(self);
    }

    /// The app closes: Core sees the end of its input.
    pub fn close(mut self) {
        drop(self.input.take());
        let mut child = self.child.lock().unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while child.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline, "Core outlived the app");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Core {
    fn drop(&mut self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
