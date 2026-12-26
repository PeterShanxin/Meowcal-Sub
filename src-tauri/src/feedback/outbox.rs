//! Confirmed reports that are not posted yet, so that they go on after the app restarts.
//!
//! One file holds the upload as it was first tried. Its diagnostics and encrypted
//! attachments are readable only by the maintainers, and the whole file only by the
//! current Windows account. It goes when the report is posted, refused or cancelled,
//! and with the logs, seven days after the confirmation.
use super::{protect, require_main, windows_label};
use crate::log_retention::RETENTION;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewWindow};
use uuid::Uuid;

const DIRECTORY: &str = "feedback-outbox";
const EXTENSION: &str = "report";
const SWEEP_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// One upload. The receiver recognizes a later try by its unchanged version and public part.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct Report {
    /// The ID that the receiver knows. It changes only when the receiver has dropped the upload.
    pub(crate) id: Uuid,
    pub(crate) category: String,
    pub(crate) title: String,
    pub(crate) version: String,
    pub(crate) windows: String,
    /// Milliseconds since the Unix epoch.
    confirmed_at: i64,
    #[serde(skip)]
    pub(crate) payload: Vec<u8>,
}

impl Report {
    pub(crate) fn new(id: Uuid, category: String, title: String, payload: Vec<u8>) -> Self {
        Self {
            id,
            category,
            title: title.trim().into(),
            version: env!("CARGO_PKG_VERSION").into(),
            windows: windows_label(),
            confirmed_at: chrono::Utc::now().timestamp_millis(),
            payload,
        }
    }

    fn encode(&self) -> io::Result<Vec<u8>> {
        let header = serde_json::to_vec(self)?;
        let mut bytes = Vec::with_capacity(4 + header.len() + self.payload.len());
        bytes.extend((header.len() as u32).to_be_bytes());
        bytes.extend(header);
        bytes.extend(&self.payload);
        Ok(bytes)
    }

    fn decode(bytes: &[u8]) -> Option<Self> {
        let (length, rest) = bytes.split_at_checked(4)?;
        let length = u32::from_be_bytes(length.try_into().ok()?) as usize;
        let (header, payload) = rest.split_at_checked(length)?;
        let mut report: Self = serde_json::from_slice(header).ok()?;
        report.payload = payload.to_vec();
        Some(report)
    }

    fn expired(&self, now: i64) -> bool {
        now.saturating_sub(self.confirmed_at) > RETENTION.as_millis() as i64
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    request_id: Uuid,
    title: String,
}

/// The folder of the waiting reports. Without a data folder it keeps nothing.
#[derive(Clone)]
pub(crate) struct Outbox(Option<PathBuf>);

impl Outbox {
    pub(crate) fn of(app: &impl Manager<tauri::Wry>) -> Self {
        Self(
            app.path()
                .app_data_dir()
                .ok()
                .map(|dir| dir.join(DIRECTORY)),
        )
    }

    #[cfg(test)]
    pub(crate) fn at(dir: PathBuf) -> Self {
        Self(Some(dir))
    }

    fn file(&self, id: Uuid) -> Option<PathBuf> {
        Some(self.0.as_ref()?.join(format!("{id}.{EXTENSION}")))
    }

    /// Keep the first upload of `id`. A later try of the same report changes nothing.
    pub(crate) fn keep(&self, id: Uuid, report: &Report) {
        if let Some(file) = self.file(id).filter(|file| !file.exists()) {
            if let Err(error) = write(&file, report) {
                tracing::error!(%error, "A feedback report cannot go on after a restart");
            }
        }
    }

    fn read(&self, id: Uuid, now: i64) -> Option<Report> {
        let file = self.file(id)?;
        match read(&file) {
            Ok(report) if report.as_ref().is_some_and(|report| !report.expired(now)) => report,
            Ok(_) => {
                self.delete(&[id]);
                None
            }
            Err(error) => {
                tracing::error!(%error, "A waiting feedback report is unavailable");
                None
            }
        }
    }

    fn delete(&self, ids: &[Uuid]) {
        for file in ids.iter().filter_map(|id| self.file(*id)) {
            match fs::remove_file(file) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => {
                    tracing::error!(%error, "A feedback report could not be removed");
                }
                _ => {}
            }
        }
    }

    /// What waits, oldest first. Expired and damaged reports and interrupted writes go.
    fn pending(&self, now: i64) -> Vec<Pending> {
        let entries = self.0.as_ref().and_then(|dir| fs::read_dir(dir).ok());
        let mut waiting = Vec::new();
        for path in entries.into_iter().flatten().flatten().map(|e| e.path()) {
            let name = path.file_stem().and_then(|name| name.to_str());
            let id = name.and_then(|name| Uuid::parse_str(name).ok());
            match id.filter(|_| path.extension().is_some_and(|e| e == EXTENSION)) {
                Some(id) => waiting.extend(self.read(id, now).map(|report| (id, report))),
                None => drop(fs::remove_file(path)),
            }
        }
        waiting.sort_by_key(|(_, report)| report.confirmed_at);
        let pending = |(request_id, Report { title, .. })| Pending { request_id, title };
        waiting.into_iter().map(pending).collect()
    }

    /// Remove what is too old, also while the app runs for a long time.
    fn sweep(&self, now: SystemTime) {
        let entries = self.0.as_ref().and_then(|dir| fs::read_dir(dir).ok());
        for entry in entries.into_iter().flatten().flatten() {
            let changed = entry.metadata().and_then(|data| data.modified());
            let age = changed
                .ok()
                .and_then(|changed| now.duration_since(changed).ok());
            if age.is_some_and(|age| age > RETENTION) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    pub(crate) async fn load(&self, id: Uuid) -> Option<Report> {
        self.run(move |outbox| outbox.read(id, chrono::Utc::now().timestamp_millis()))
            .await
            .flatten()
    }

    /// Give the report an ID that the receiver has not seen. `None` when it was cancelled
    /// or the ID cannot be kept: a later try could then post the report twice.
    pub(crate) async fn renew(&self, id: Uuid, mut report: Report) -> Option<Report> {
        report.id = Uuid::new_v4();
        self.run(move |outbox| {
            let file = outbox.file(id).filter(|file| file.exists())?;
            match write(&file, &report) {
                Ok(()) => Some(report),
                Err(error) => {
                    tracing::error!(%error, "A renewed feedback report could not be kept");
                    None
                }
            }
        })
        .await
        .flatten()
    }

    pub(crate) async fn remove(&self, ids: Vec<Uuid>) {
        self.run(move |outbox| outbox.delete(&ids)).await;
    }

    async fn run<T: Send + 'static>(
        &self,
        action: impl FnOnce(&Self) -> T + Send + 'static,
    ) -> Option<T> {
        let outbox = self.clone();
        tokio::task::spawn_blocking(move || action(&outbox))
            .await
            .ok()
    }
}

/// `None` when the file is gone or damaged. An error means that it may still be whole.
fn read(file: &Path) -> io::Result<Option<Report>> {
    match fs::read(file) {
        Ok(bytes) => Ok(protect::unprotect(&bytes)
            .ok()
            .and_then(|bytes| Report::decode(&bytes))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// The file carries the time of the confirmation, also after a renewal, so that `sweep`
/// does not have to open it.
fn write(file: &Path, report: &Report) -> io::Result<()> {
    let bytes = protect::protect(&report.encode()?)?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let confirmed = UNIX_EPOCH + Duration::from_millis(report.confirmed_at.max(0) as u64);
    let stage = file.with_extension("tmp");
    let result = File::create(&stage)
        .and_then(|mut file| {
            file.write_all(&bytes)?;
            file.set_modified(confirmed)?;
            file.sync_all()
        })
        .and_then(|()| fs::rename(&stage, file));
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result
}

/// Remove expired reports while the app runs.
pub fn start(app: &AppHandle) {
    let outbox = Outbox::of(app);
    let sweeps = move || loop {
        outbox.sweep(SystemTime::now());
        std::thread::sleep(SWEEP_INTERVAL);
    };
    if std::thread::Builder::new()
        .name("feedback-retention".into())
        .spawn(sweeps)
        .is_err()
    {
        tracing::warn!("Feedback report cleanup could not start");
    }
}

/// The reports that a closed app left behind.
#[tauri::command]
pub async fn feedback_pending(window: WebviewWindow) -> Result<Vec<Pending>, String> {
    require_main(&window)?;
    let now = chrono::Utc::now().timestamp_millis();
    let outbox = Outbox::of(&window);
    let pending = outbox.run(move |outbox| outbox.pending(now)).await;
    Ok(pending.unwrap_or_default())
}

/// The reporter does not want these reports posted any more.
#[tauri::command]
pub async fn feedback_withdraw(
    window: WebviewWindow,
    request_ids: Vec<Uuid>,
) -> Result<(), String> {
    require_main(&window)?;
    Outbox::of(&window).remove(request_ids).await;
    Ok(())
}

#[cfg(test)]
#[path = "outbox_tests.rs"]
pub(crate) mod tests;
