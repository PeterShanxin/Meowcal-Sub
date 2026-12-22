//! The cached diagnostic record listing and its cross-process validity stamp.
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

const LISTING_TRUSTED_FOR: Duration = Duration::from_secs(30);
const SAME_TIME_WITHIN: Duration = Duration::from_millis(50);
static LISTING: Mutex<Option<Listing>> = Mutex::new(None);

pub(super) struct Listing {
    root: PathBuf,
    stamp: Option<SystemTime>,
    scanned_at: Instant,
    pub(super) records: Vec<(PathBuf, u64)>,
}

fn modified(root: &Path) -> Option<SystemTime> {
    std::fs::metadata(root)
        .and_then(|meta| meta.modified())
        .ok()
}

impl Listing {
    fn read(root: &Path, wrote_last: bool, known: Option<Self>, now: Instant) -> io::Result<Self> {
        if let Some(listing) = known.filter(|listing| {
            wrote_last
                && listing.root == root
                && now.saturating_duration_since(listing.scanned_at) < LISTING_TRUSTED_FOR
                && listing.stamp.is_some_and(|stamp| {
                    modified(root) == Some(stamp)
                        && stamp.elapsed().is_ok_and(|since| since >= SAME_TIME_WITHIN)
                })
        }) {
            return Ok(listing);
        }
        Ok(Self {
            root: root.to_path_buf(),
            stamp: None,
            scanned_at: now,
            records: super::records(root)?,
        })
    }

    // Updating the listing after our own write must not extend the full-scan deadline.
    fn updated(mut self) -> Option<Self> {
        self.stamp = modified(&self.root);
        self.stamp?;
        Some(self)
    }
}

/// Only a complete signature identifies a successful writer.
pub(super) fn last_writer(mut lock: &File) -> Option<u32> {
    let mut signed = String::new();
    lock.seek(SeekFrom::Start(0)).ok()?;
    lock.take(16).read_to_string(&mut signed).ok()?;
    signed.strip_suffix('\n')?.parse().ok()
}

/// Invalidate the previous signature before the first disk mutation.
pub(super) fn mark_dirty(lock: &File) -> io::Result<()> {
    lock.set_len(0)
}

pub(super) fn sign(mut lock: &File) -> io::Result<()> {
    lock.seek(SeekFrom::Start(0))?;
    writeln!(lock, "{}", std::process::id())
}

/// Consume the cache under the writer lock; a failed write leaves it invalid.
pub(super) fn listed(root: &Path, wrote_last: bool) -> io::Result<Listing> {
    let known = crate::sync_utils::lock_or_recover(&LISTING).take();
    Listing::read(root, wrote_last, known, Instant::now())
}

pub(super) fn remember(listing: Listing) {
    *crate::sync_utils::lock_or_recover(&LISTING) = listing.updated();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_writes_do_not_extend_the_full_scan_deadline() -> io::Result<()> {
        let root = super::super::scratch_directory();
        let record = root.join("record-1-1-1");
        std::fs::create_dir(&record)?;
        std::fs::write(record.join("record.json"), b"old")?;
        let start = Instant::now();
        let mut listing = Listing::read(&root, false, None, start)?.updated().unwrap();
        std::thread::sleep(SAME_TIME_WITHIN + Duration::from_millis(10));
        // Changing a child file does not advance the root's directory stamp.
        std::fs::write(record.join("record.json"), b"larger")?;
        assert_eq!(modified(&root), listing.stamp);
        for second in 1..30 {
            listing = Listing::read(
                &root,
                true,
                Some(listing),
                start + Duration::from_secs(second),
            )?
            .updated()
            .unwrap();
            assert_eq!(listing.records[0].1, 3);
        }
        let listing = Listing::read(&root, true, Some(listing), start + LISTING_TRUSTED_FOR)?;
        assert_eq!(listing.records[0].1, 6);
        std::fs::remove_dir_all(root)
    }

    #[test]
    fn incomplete_signature_is_not_a_successful_writer() -> io::Result<()> {
        let root = super::super::scratch_directory();
        let lock = File::options()
            .create_new(true)
            .read(true)
            .write(true)
            .open(root.join(".writer.lock"))?;
        sign(&lock)?;
        assert_eq!(last_writer(&lock), Some(std::process::id()));
        mark_dirty(&lock)?;
        assert_eq!(last_writer(&lock), None);
        (&lock).seek(SeekFrom::Start(0))?;
        write!(&lock, "{}", std::process::id())?;
        assert_eq!(last_writer(&lock), None);
        drop(lock);
        std::fs::remove_dir_all(root)
    }
}
