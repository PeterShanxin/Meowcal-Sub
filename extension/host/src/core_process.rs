//! One Meowcal Core process and its request-and-answer protocol.

use crate::options::Options;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Error, ErrorKind, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

const API: u32 = 1;
const EXIT_LIMIT: Duration = Duration::from_secs(1);

#[derive(Debug)]
pub struct CoreError {
    /// A code the extension has a message for.
    pub code: String,
}

impl CoreError {
    pub fn new(code: &str) -> Self {
        Self { code: code.into() }
    }

    fn from_core(error: &Value) -> Self {
        Self::new(match error["code"].as_str() {
            Some("CORE_ASSETS_UNVERIFIED") => "model-missing",
            Some("ENGINE_UNSUPPORTED_PLATFORM") => "platform-unsupported",
            _ => "engine-failed",
        })
    }
}

#[derive(Default)]
struct Life {
    cut: bool,
    input: Option<ChildStdin>,
}

/// Core's input, which another thread can close. Core then ends at once, also in the middle of a
/// request, and takes its translation worker with it.
#[derive(Default)]
pub struct Lifeline {
    life: Mutex<Life>,
}

impl Lifeline {
    pub fn cut(&self) {
        *self.lock() = Life {
            cut: true,
            input: None,
        };
    }

    pub fn is_cut(&self) -> bool {
        self.lock().cut
    }

    /// Takes the input of a new process, unless the line was cut before it started.
    fn attach(&self, input: Option<ChildStdin>) {
        let mut life = self.lock();
        life.input = if life.cut { None } else { input };
    }

    fn write(&self, header: &Value, body: &[u8]) -> std::io::Result<()> {
        let mut life = self.lock();
        let input = life.input.as_mut().ok_or(ErrorKind::BrokenPipe)?;
        input.write_all(format!("{header}\n").as_bytes())?;
        input.write_all(body)?;
        input.flush()
    }

    fn lock(&self) -> MutexGuard<'_, Life> {
        self.life.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub struct CoreProcess {
    child: Child,
    lifeline: Arc<Lifeline>,
    output: BufReader<ChildStdout>,
    next_id: u64,
    pub model: String,
}

impl CoreProcess {
    pub fn start(
        program: &Path,
        options: &Options,
        lifeline: &Arc<Lifeline>,
    ) -> Result<Self, CoreError> {
        let version = version(program)?;
        let mut child = command(program)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // Core writes diagnostics there that nobody would read.
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| CoreError::new("core-missing"))?;
        lifeline.attach(child.stdin.take());
        let output = child.stdout.take().ok_or(CoreError::new("engine-failed"))?;
        let mut core = Self {
            child,
            lifeline: lifeline.clone(),
            output: BufReader::new(output),
            next_id: 1,
            model: String::new(),
        };
        // Core has no client name for the extension yet, so the prototype keeps its files in a
        // development profile, apart from what the desktop app installed.
        let mut hello = json!({
            "client": "sub1", "profile": "development", "expectedVersion": version,
        });
        if let Some(root) = &options.storage_root {
            hello["storageRoot"] = json!(root);
        }
        let answer = core.request("hello", hello)?;
        core.model = answer["model"].as_str().unwrap_or_default().into();
        Ok(core)
    }

    pub fn request(&mut self, method: &str, params: Value) -> Result<Value, CoreError> {
        self.request_with_body(method, params, &[])
    }

    pub fn request_with_body(
        &mut self,
        method: &str,
        params: Value,
        body: &[u8],
    ) -> Result<Value, CoreError> {
        let id = self.next_id;
        self.next_id += 1;
        let mut header = json!({ "id": id, "api": API, "method": method, "params": params });
        if !body.is_empty() {
            header["payloadBytes"] = json!(body.len());
        }
        self.exchange(id, &header, body)
            .map_err(|_| CoreError::new("engine-stopped"))?
    }

    fn exchange(
        &mut self,
        id: u64,
        header: &Value,
        body: &[u8],
    ) -> std::io::Result<Result<Value, CoreError>> {
        self.lifeline.write(header, body)?;
        let mut line = String::new();
        loop {
            line.clear();
            if self.output.read_line(&mut line)? == 0 {
                return Err(Error::from(ErrorKind::UnexpectedEof));
            }
            let mut answer: Value = serde_json::from_str(&line)?;
            // Progress events carry the same number, but neither a result nor an error.
            if answer["id"] != id || answer.get("event").is_some() {
                continue;
            }
            return Ok(match answer.get("error") {
                Some(error) => Err(CoreError::from_core(error)),
                None => Ok(answer["result"].take()),
            });
        }
    }
}

impl Drop for CoreProcess {
    fn drop(&mut self) {
        self.lifeline.lock().input = None;
        let started = Instant::now();
        while started.elapsed() < EXIT_LIMIT {
            if !matches!(self.child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        // Windows ends Core's translation worker together with Core.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Core only talks to a program that names its exact version. This one works with any version of
/// the protocol it knows.
fn version(program: &Path) -> Result<Value, CoreError> {
    let output = command(program)
        .arg("--version-json")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| CoreError::new("core-missing"))?;
    let mut about: Value =
        serde_json::from_slice(&output.stdout).map_err(|_| CoreError::new("engine-failed"))?;
    if about["api"] != API {
        return Err(CoreError::new("core-version"));
    }
    Ok(about["version"].take())
}

#[cfg(windows)]
fn command(program: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(not(windows))]
fn command(program: &Path) -> Command {
    Command::new(program)
}
