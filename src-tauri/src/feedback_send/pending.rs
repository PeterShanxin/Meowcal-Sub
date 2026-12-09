use super::{payload, INVALID};
use crate::feedback::{local, valid_category, valid_title};
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

const FILE: &str = "feedback-pending-v1.bin";
const MAX_HEADER: usize = 2048;
const STORAGE: &str = "FEEDBACK_LOCAL_STORAGE";
pub(super) const MISSING: &str = "FEEDBACK_NO_PENDING";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Header {
    pub id: Uuid,
    pub destination: String,
    pub version: String,
    pub title: String,
    pub category: String,
}

#[derive(Serialize)]
pub struct Summary {
    pub id: Uuid,
    pub title: String,
}

pub(super) struct Attempt {
    pub header: Header,
    pub bytes: Vec<u8>,
}

impl Attempt {
    fn valid(&self) -> bool {
        let header = &self.header;
        header.id.get_version() == Some(uuid::Version::Random)
            && valid_title(&header.title)
            && valid_category(&header.category)
            && !header.version.is_empty()
            && header.version.len() <= 64
            && self.bytes.len() <= payload::IPC_LIMIT
            && self.bytes.len() > 4
    }
}

pub(super) fn load(dir: &Path) -> Result<Option<Attempt>, String> {
    let Some(bytes) = local::read(dir, FILE)? else {
        return Ok(None);
    };
    let (len, rest) = bytes.split_at_checked(4).ok_or(STORAGE)?;
    let len = u32::from_be_bytes(len.try_into().map_err(|_| STORAGE)?) as usize;
    if len > MAX_HEADER {
        return Err(STORAGE.into());
    }
    let (header, body) = rest.split_at_checked(len).ok_or(STORAGE)?;
    let attempt = Attempt {
        header: serde_json::from_slice(header).map_err(|_| STORAGE)?,
        bytes: body.to_vec(),
    };
    if !attempt.valid() {
        return Err(STORAGE.into());
    }
    Ok(Some(attempt))
}

pub(super) fn stage(dir: &Path, attempt: Attempt) -> Result<Attempt, String> {
    if let Some(old) = load(dir)? {
        return if old.header.id == attempt.header.id {
            Ok(old)
        } else {
            Err("FEEDBACK_PREVIOUS_PENDING".into())
        };
    }
    if !attempt.valid() {
        return Err(INVALID.into());
    }
    let header = serde_json::to_vec(&attempt.header).map_err(|_| STORAGE)?;
    if header.len() > MAX_HEADER {
        return Err(STORAGE.into());
    }
    let mut bytes = Vec::with_capacity(4 + header.len() + attempt.bytes.len());
    bytes.extend((header.len() as u32).to_be_bytes());
    bytes.extend(header);
    bytes.extend(&attempt.bytes);
    local::write(dir, FILE, &bytes)?;
    Ok(attempt)
}

pub(super) fn summary(dir: &Path) -> Result<Option<Summary>, String> {
    Ok(load(dir)?.map(|attempt| Summary {
        id: attempt.header.id,
        title: attempt.header.title,
    }))
}

pub(super) fn clear(dir: &Path, id: Uuid) -> Result<(), String> {
    if load(dir)?.is_some_and(|old| old.header.id == id) {
        local::clear(dir, FILE)?;
    }
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_new_process_reads_the_frozen_submission_without_replacing_it() {
        let dir = std::env::temp_dir().join(format!("meowcal-pending-test-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let _cleanup = scopeguard::guard(&dir, |path| {
            let _ = std::fs::remove_dir_all(path);
        });
        let first = Uuid::new_v4();
        let attempt = |id, bytes: &[u8]| Attempt {
            header: Header {
                id,
                destination: "https://example.test/v3/reports".into(),
                version: "0.14.0".into(),
                title: "Fictional feedback".into(),
                category: "other".into(),
            },
            bytes: bytes.to_vec(),
        };
        let original = b"fictional sealed upload";
        assert_eq!(
            stage(&dir, attempt(first, original)).unwrap().bytes,
            original
        );
        let loaded = load(&dir).unwrap().unwrap();
        assert_eq!(loaded.header.id, first);
        assert_eq!(loaded.bytes, original);
        let other = Uuid::new_v4();
        assert!(stage(&dir, attempt(other, b"new draft content")).is_err());
        clear(&dir, other).unwrap();
        assert_eq!(summary(&dir).unwrap().unwrap().id, first);
        clear(&dir, first).unwrap();
        assert!(load(&dir).unwrap().is_none());
    }
}
