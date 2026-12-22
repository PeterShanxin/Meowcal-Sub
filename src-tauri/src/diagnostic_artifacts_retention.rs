//! Lists and removes whole evidence records for `log_retention`.
use super::{
    inspect, is_link, mark_dirty, newest_repeat, owned_name, plain_directory, record_size,
    writer_lock, PENDING_MARKER, REPEAT_MARKER,
};
use crate::log_retention::Saved;
use std::collections::HashMap;
use std::fs::File;
use std::io;
use std::path::Path;
use std::time::{Duration, Instant, SystemTime};

/// Every removable record under `root`. A record that holds an unexpected
/// file, or is a link, is left out and so preserved whole.
pub(crate) fn evidence(root: &Path) -> Vec<Saved> {
    if !std::fs::symlink_metadata(root).is_ok_and(|meta| meta.is_dir() && !is_link(&meta)) {
        return Vec::new();
    }
    let mut repeats: Vec<(usize, String)> = Vec::new();
    let mut times: HashMap<String, SystemTime> = HashMap::new();
    let mut found = Vec::new();
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !owned_name(&name) || !meta.is_dir() || is_link(&meta) {
            continue;
        }
        let Ok((size, saved)) = inspect(&path) else {
            continue;
        };
        // An interrupted write can leave a record without its files.
        let Some(used) = saved.or_else(|| meta.modified().ok()) else {
            continue;
        };
        if let Ok(Some(repeat)) = newest_repeat(root, &path) {
            repeats.push((found.len(), repeat));
        }
        times.insert(name, used);
        found.push(Saved {
            path,
            size,
            used,
            repeated: false,
        });
    }
    for (index, repeat) in repeats {
        let image: &mut Saved = &mut found[index];
        image.repeated = true;
        if let Some(repeated) = times.get(&repeat) {
            image.used = image.used.max(*repeated);
        }
    }
    found
}

/// How long removals keep evidence writes waiting before one gets its turn.
const TURN: Duration = Duration::from_millis(500);

/// Removes evidence records under the writer lock and keeps the lock between
/// them. After each release the next evidence write reads the whole folder
/// again, so a lock per record would leave a sweep waiting behind playback.
pub(crate) struct Removal<'a> {
    root: &'a Path,
    lock: Option<(File, Instant)>,
}

impl<'a> Removal<'a> {
    pub(crate) fn new(root: &'a Path) -> Self {
        Self { root, lock: None }
    }

    /// Remove one record after looking at it again. An image stays while its
    /// newest repeat is on disk.
    pub(crate) fn remove(&mut self, record: &Path) -> io::Result<()> {
        if self
            .lock
            .take_if(|(_, since)| since.elapsed() >= TURN)
            .is_some()
        {
            // Longer than a waiting writer takes to look at the lock again.
            std::thread::sleep(TURN / 10);
        }
        if self.lock.is_none() {
            let lock = writer_lock(self.root)?;
            // Without a signature no process trusts the listing it remembers.
            mark_dirty(&lock)?;
            self.lock = Some((lock, Instant::now()));
        }
        record_size(record)?;
        if newest_repeat(self.root, record)?.is_some() {
            return Err(io::Error::other("Diagnostics image is still in use"));
        }
        remove_record(record)
    }
}

pub(super) fn remove_record(directory: &Path) -> io::Result<()> {
    plain_directory(directory)?;
    // The image goes first: while a viewer holds it, the record stays whole.
    for name in ["input.png", REPEAT_MARKER, PENDING_MARKER, "record.json"] {
        match std::fs::remove_file(directory.join(name)) {
            Ok(()) => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
    }
    std::fs::remove_dir(directory)
}
