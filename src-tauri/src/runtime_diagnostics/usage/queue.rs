//! Persist consent, the rate limit and local deduplication keys together.
//! The pending body is reconstructed from the diagnostics at each read. No
//! copied session fields or paths survive a record's deletion.
use super::super::{record::Channel, store, Record};
use super::summary::Batch;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_STATE: u64 = 8 * 1024 * 1024;
const STATE: &str = "usage-v2.json";
type Records = BTreeMap<String, Record>;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Pending {
    id: Uuid,
    keys: Vec<String>,
    digest: String,
    attempted: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Ledger {
    // None means neither Setup nor Home has asked yet.
    pub choice: Option<bool>,
    last_attempt: Option<Duration>,
    pending: Option<Pending>,
    enabled_since: Option<SystemTime>,
    // Only final writes made under the current consent can enqueue anything.
    eligible: BTreeMap<String, Duration>,
}

fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

fn record_key(path: &Path, record: &Record) -> io::Result<String> {
    let mut hash = Sha256::new();
    hash.update(
        path.file_name()
            .ok_or(io::ErrorKind::InvalidInput)?
            .as_encoded_bytes(),
    );
    hash.update(serde_json::to_vec(record)?);
    Ok(format!("{:x}", hash.finalize()))
}

impl Ledger {
    pub fn choose(&mut self, enabled: bool) {
        self.choice = Some(enabled);
        if enabled {
            self.enabled_since.get_or_insert_with(SystemTime::now);
        } else {
            self.enabled_since = None;
            self.pending = None;
            self.eligible.clear();
        }
    }

    fn due(&self, now: Duration) -> bool {
        self.choice == Some(true)
            && self
                .last_attempt
                .is_none_or(|last| now.saturating_sub(last) >= DAY)
    }

    fn settle(&mut self, keys: Vec<String>) {
        for key in keys {
            self.eligible.remove(&key);
        }
    }

    fn prepare(&mut self, records: &Records, now: Duration) -> Option<Batch> {
        self.eligible.retain(|_, until| *until > now);
        if let Some(saved) = &self.pending {
            let candidates = saved
                .keys
                .iter()
                .filter(|key| self.eligible.contains_key(*key))
                .filter_map(|key| records.get_key_value(key));
            if let Some(batch) = Batch::build(saved.id, candidates) {
                if batch.keys == saved.keys && digest(&batch.body) == saved.digest {
                    return Some(batch);
                }
            }
            // If an attempted request changed or expired, its remaining rows
            // cannot safely be re-keyed. The receiver might have accepted them.
            if saved.attempted {
                self.settle(saved.keys.clone());
            }
            self.pending = None;
        }
        let candidates = records
            .iter()
            .filter(|(key, _)| self.eligible.contains_key(*key));
        let batch = Batch::build(Uuid::new_v4(), candidates)?;
        self.pending = Some(Pending {
            id: batch.id,
            keys: batch.keys.clone(),
            digest: digest(&batch.body),
            attempted: false,
        });
        Some(batch)
    }

    fn reserve(&mut self, records: &Records, now: Duration) -> Option<Batch> {
        if !self.due(now) {
            return None;
        }
        let batch = self.prepare(records, now)?;
        self.last_attempt = Some(now);
        self.pending.as_mut()?.attempted = true;
        Some(batch)
    }

    pub fn finish(&mut self, id: Uuid) {
        if let Some(saved) = self.pending.take_if(|p| p.id == id && p.attempted) {
            self.settle(saved.keys);
        }
    }
}

#[derive(Clone)]
pub(super) struct Files {
    pub state: PathBuf,
    pub logs: PathBuf,
    pub channel: Channel,
}

impl Files {
    fn lock(&self, name: &str) -> io::Result<File> {
        fs::create_dir_all(&self.state)?;
        let lock = File::options()
            .write(true)
            .read(true)
            .create(true)
            .truncate(false)
            .open(self.state.join(name))?;
        lock.lock()?;
        Ok(lock)
    }

    // Shared by every process using this profile. Never acquire this lock
    // while holding the ledger lock. The sender still needs to read consent.
    pub fn delivery_lock(&self) -> io::Result<File> {
        self.lock("usage-delivery.lock")
    }

    pub fn authorized(&self, id: Uuid) -> io::Result<bool> {
        self.update(|ledger| {
            Ok(ledger.choice == Some(true)
                && ledger
                    .pending
                    .as_ref()
                    .is_some_and(|p| p.id == id && p.attempted))
        })
    }

    pub fn update<T>(&self, change: impl FnOnce(&mut Ledger) -> io::Result<T>) -> io::Result<T> {
        let _lock = self.lock("usage.lock")?;
        let destination = self.state.join(STATE);
        let mut ledger = match read_limited(&destination, MAX_STATE) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ledger::default(),
            Err(error) => return Err(error),
        };
        let before = ledger.clone();
        let result = change(&mut ledger)?;
        if ledger != before {
            let bytes = serde_json::to_vec(&ledger)?;
            if bytes.len() as u64 > MAX_STATE {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let temp = self.state.join(format!("usage-{}.tmp", Uuid::new_v4()));
            let mut file = File::create_new(&temp)?;
            let written = file.write_all(&bytes).and_then(|()| file.sync_all());
            drop(file);
            written
                .and_then(|()| fs::rename(&temp, &destination))
                .inspect_err(|_| {
                    let _ = fs::remove_file(temp);
                })?;
        }
        Ok(result)
    }

    pub fn enroll(&self, path: &Path, record: &Record, started: SystemTime) -> io::Result<()> {
        if record.channel != self.channel || record.app_version != env!("CARGO_PKG_VERSION") {
            return Ok(());
        }
        self.update(|ledger| {
            if ledger.choice == Some(true)
                && ledger.enabled_since.is_some_and(|since| started >= since)
            {
                let now = SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .map_err(io::Error::other)?;
                ledger.eligible.retain(|_, until| *until > now);
                ledger.eligible.insert(
                    record_key(path, record)?,
                    now.saturating_add(store::RETENTION),
                );
            }
            Ok(())
        })
    }

    pub fn preview(&self, now: SystemTime) -> io::Result<Option<String>> {
        self.update(|ledger| {
            if ledger.choice != Some(true) || ledger.eligible.is_empty() {
                return Ok(None);
            }
            let records = self.records(now)?;
            let elapsed = now
                .duration_since(SystemTime::UNIX_EPOCH)
                .map_err(io::Error::other)?;
            Ok(ledger.prepare(&records, elapsed).map(|b| b.body))
        })
    }

    pub fn reserve(&self, now: SystemTime) -> io::Result<Option<Batch>> {
        let elapsed = now
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_err(io::Error::other)?;
        self.update(|ledger| {
            if !ledger.due(elapsed) || ledger.eligible.is_empty() {
                return Ok(None);
            }
            Ok(ledger.reserve(&self.records(now)?, elapsed))
        })
    }

    fn records(&self, now: SystemTime) -> io::Result<Records> {
        let mut records = Records::new();
        let dir = match fs::read_dir(&self.logs) {
            Ok(dir) => dir,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(records),
            Err(error) => return Err(error),
        };
        for entry in dir {
            let entry = entry?;
            let path = entry.path();
            if !store::is_record_file(&path)
                || !entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("meowcal-sub_")
                || !entry.file_type()?.is_file()
            {
                continue;
            }
            let metadata = entry.metadata()?;
            if metadata.len() > 64 * 1024 {
                continue;
            }
            let modified = metadata.modified()?;
            if !matches!(now.duration_since(modified), Ok(age) if age < store::RETENTION) {
                continue;
            }
            let bytes = read_limited(&path, 64 * 1024)?;
            let Ok(record) = serde_json::from_slice::<Record>(&bytes) else {
                continue;
            };
            if record.channel == self.channel && record.validate().is_ok() {
                records.insert(record_key(&path, &record)?, record);
            }
        }
        Ok(records)
    }
}

fn read_limited(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}
