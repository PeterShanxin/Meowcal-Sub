use super::{import, Pack};
use crate::engine_artifact_io::{download_file, file_matches, ArtifactKind};
use crate::sha256::{digest_reader, encode_hex};
use crate::storage::Lease;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use tokio::fs;

pub(super) fn io_error(e: std::io::Error) -> String {
    format!("OCR_PACK_STORAGE: {e}")
}

// A sibling may contain junctions nested below a valid partition. Check the
// path relative to the caller's storage base before touching pack files.
pub(super) fn checked(root: &Path, path: PathBuf) -> Result<PathBuf, String> {
    let base = root
        .ancestors()
        .nth(4)
        .ok_or("OCR_PACK_STORAGE: invalid partition")?;
    for p in path.ancestors().take_while(|p| *p != base) {
        match p.symlink_metadata() {
            Ok(meta) => {
                #[cfg(windows)]
                let linked = std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0;
                #[cfg(not(windows))]
                let linked = meta.is_symlink();
                if linked {
                    return Err("OCR_PACK_STORAGE: linked storage path".into());
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(io_error(e)),
        }
    }
    Ok(path)
}

impl Pack {
    pub(crate) fn installed(&self, root: &Path) -> Result<bool, String> {
        checked(root, self.slot(root))?
            .try_exists()
            .map_err(io_error)
    }

    pub(super) fn work(&self, root: &Path) -> Result<PathBuf, String> {
        checked(
            root,
            root.join("ocr-packs")
                .join(format!(".{}", self.identity_name())),
        )
    }

    pub(super) async fn valid(&self, root: &Path) -> Result<bool, String> {
        let path = checked(root, self.slot(root).join("model.onnx"))?;
        file_matches(&path, self.model.size, &self.model.sha256).await
    }

    // Read and hash the same bounded bytes RTen will load.
    pub(crate) fn read_model(&self, root: &Path) -> Result<Vec<u8>, String> {
        let path = checked(root, self.slot(root).join("model.onnx"))?;
        let file = std::fs::File::open(path).map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                "OCR_PACK_NOT_INSTALLED: install the recognition pack first".into()
            } else {
                io_error(e)
            }
        })?;
        let mut bytes = Vec::new();
        file.take(self.model.size + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        if bytes.len() as u64 != self.model.size
            || encode_hex(&digest_reader(&mut bytes.as_slice())?) != self.model.sha256
        {
            return Err("OCR_PACK_DAMAGED: recognition model size or digest mismatch".into());
        }
        Ok(bytes)
    }
}

/// Held by every pack user in place of the partition lock, so a retained
/// recognizer does not block translation installs or repairs in the same
/// partition. Reclaim checks it before removing a partition.
const READERS: &str = "ocr-packs/.readers";

/// The readers lock excludes reclaim. The pack lock excludes replacement and
/// removal while an OCR worker retains this recognizer.
pub(crate) struct PackLease {
    _pack: Lease,
    _readers: Lease,
}
impl PackLease {
    pub(crate) fn acquire(pack: &Pack, root: &Path, exclusive: bool) -> Result<Self, String> {
        let locks = root.join("ocr-packs").join(".locks").join(&pack.id);
        let readers_dir = root.join(READERS);
        checked(root, root.join("assets.lock"))?;
        // Entering through the partition lock fails while reclaim holds it.
        let _entry = Lease::try_acquire(root, false)?;
        checked(root, readers_dir.join("assets.lock"))?;
        let readers = Lease::try_acquire(&readers_dir, false)?;
        checked(root, locks.join("assets.lock"))?;
        let guard = Lease::try_acquire(&locks, exclusive).map_err(|e| {
            if e.starts_with("CORE_ASSETS_BUSY:") {
                "OCR_PACK_IN_USE: another operation is using the recognition pack".into()
            } else {
                e
            }
        })?;
        Ok(Self {
            _pack: guard,
            _readers: readers,
        })
    }
}

/// True while any process holds a pack in `root`. The caller holds the
/// partition exclusively, so no new reader can start.
pub(crate) fn readers_busy(root: &Path) -> Result<bool, String> {
    let readers_dir = root.join(READERS);
    if !readers_dir.try_exists().map_err(io_error)? {
        return Ok(false);
    }
    match Lease::try_acquire(&readers_dir, true) {
        Ok(_) => Ok(false),
        Err(e) if e.starts_with("CORE_ASSETS_BUSY:") => Ok(true),
        Err(e) => Err(e),
    }
}

pub(super) async fn install(
    pack: &Pack,
    root: &Path,
    allow_download: bool,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    let _write = PackLease::acquire(pack, root, true)?;
    if !pack.valid(root).await? {
        restore(pack, root, allow_download, progress).await?;
    }
    pack.finish_carry(root).await
}

pub(super) async fn import_pending(pack: &Pack, root: &Path) -> Result<(), String> {
    let _write = PackLease::acquire(pack, root, true)?;
    if !pack.pending(root)? {
        return Ok(());
    }
    if !pack.valid(root).await? {
        restore(pack, root, false, &|_| {}).await?;
    }
    pack.finish_carry(root).await
}

async fn restore(
    pack: &Pack,
    root: &Path,
    allow_download: bool,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    let siblings = crate::storage_partitions::sibling_partitions(root);
    let mut busy = None;
    for source in siblings.own.into_iter().chain(siblings.shared) {
        match import::adopt(pack, root, &source).await {
            Ok(true) => return Ok(()),
            Ok(false) => (),
            Err(e) if e.starts_with("OCR_PACK_IN_USE:") || e.starts_with("CORE_ASSETS_BUSY:") => {
                busy = Some(e)
            }
            Err(e) => return Err(e),
        }
    }
    if let Some(error) = busy {
        return Err(error);
    }
    if !allow_download {
        return Err("OCR_PACK_DAMAGED: no verified local copy is available".into());
    }
    let work = pack.work(root)?;
    fs::create_dir_all(&work).await.map_err(io_error)?;
    let download = checked(root, work.join("download.onnx"))?;
    checked(root, download.with_extension("download.part"))?;
    download_file(
        progress,
        &pack.model.url,
        &download,
        Some(pack.model.size),
        ArtifactKind::RecognitionPack,
    )
    .await?;
    if !file_matches(&download, pack.model.size, &pack.model.sha256).await? {
        fs::remove_file(download).await.map_err(io_error)?;
        return Err("OCR_PACK_DAMAGED: downloaded recognition model digest mismatch".into());
    }
    promote(pack, root, &download).await
}

// An installed directory records install intent even when its model goes
// missing. The first rename publishes the whole pack; repair swaps one file.
pub(super) async fn promote(pack: &Pack, root: &Path, verified: &Path) -> Result<(), String> {
    let slot = checked(root, pack.slot(root))?;
    if slot.try_exists().map_err(io_error)? {
        return fs::rename(verified, checked(root, slot.join("model.onnx"))?)
            .await
            .map_err(io_error);
    }
    let candidate = checked(root, pack.work(root)?.join("verified"))?;
    fs::create_dir_all(&candidate).await.map_err(io_error)?;
    fs::rename(verified, checked(root, candidate.join("model.onnx"))?)
        .await
        .map_err(io_error)?;
    fs::rename(candidate, slot).await.map_err(io_error)
}

pub(super) async fn repair(
    pack: &Pack,
    root: &Path,
    allow_download: bool,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<Option<&'static str>, String> {
    if !pack.installed(root)? && !pack.pending(root)? {
        return Ok(None);
    }
    {
        let _read = PackLease::acquire(pack, root, false)?;
        if !pack.installed(root)? && !pack.pending(root)? {
            return Ok(None);
        }
        if pack.valid(root).await? {
            return Ok(Some("healthy"));
        }
    }
    let _write = PackLease::acquire(pack, root, true)?;
    if !pack.installed(root)? && !pack.pending(root)? {
        return Ok(None);
    }
    if pack.valid(root).await? {
        return Ok(Some("healthy"));
    }
    restore(pack, root, allow_download, progress).await?;
    pack.finish_carry(root).await?;
    Ok(Some("restored"))
}

pub(super) async fn remove(pack: &Pack, root: &Path) -> Result<(), String> {
    let _write = PackLease::acquire(pack, root, true)?;
    pack.finish_carry(root).await?;
    let work = pack.work(root)?;
    if work.try_exists().map_err(io_error)? {
        fs::remove_dir_all(&work).await.map_err(io_error)?;
    }
    if pack.installed(root)? {
        fs::rename(pack.slot(root), &work).await.map_err(io_error)?;
        fs::remove_dir_all(work).await.map_err(io_error)?;
    }
    Ok(())
}
