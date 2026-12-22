//! Lists and removes whole evidence records for `log_retention`.
use super::{
    inspect, is_link, newest_repeat, owned_name, plain_directory, record_size, writer_lock,
    PENDING_MARKER, REPEAT_MARKER,
};
use crate::log_retention::Saved;
use std::collections::HashMap;
use std::io;
use std::path::Path;
use std::time::SystemTime;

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

/// Remove one record under the writer lock, after looking at it again. An
/// image stays while its newest repeat is on disk.
pub(crate) fn remove_evidence(root: &Path, record: &Path) -> io::Result<()> {
    let lock = writer_lock(root)?;
    record_size(record)?;
    if newest_repeat(root, record)?.is_some() {
        return Err(io::Error::other("Diagnostics image is still in use"));
    }
    // Without a signature no process trusts the listing it remembers.
    lock.set_len(0)?;
    remove_record(record)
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
