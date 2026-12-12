use super::{import, Pack};
use crate::engine_artifact_io::{download_verified, file_matches, ArtifactKind, VerifiedFile};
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

    pub(super) async fn model_valid(&self, root: &Path) -> Result<bool, String> {
        let path = checked(root, self.slot(root).join("model.onnx"))?;
        file_matches(&path, self.model.size, &self.model.sha256).await
    }

    pub(super) fn dictionary_path(&self, root: &Path) -> Result<PathBuf, String> {
        checked(root, self.slot(root).join("dictionary.json"))
    }

    pub(super) async fn valid(&self, root: &Path) -> Result<bool, String> {
        Ok(self.model_valid(root).await?
            && self
                .dictionary_matches(&self.dictionary_path(root)?)
                .await?)
    }

    async fn dictionary_matches(&self, path: &Path) -> Result<bool, String> {
        file_matches(path, self.dictionary.size as u64, &self.dictionary.sha256).await
    }

    pub(crate) fn read_model(&self, root: &Path) -> Result<Vec<u8>, String> {
        let path = checked(root, self.slot(root).join("model.onnx"))?;
        read_verified(&path, self.model.size, &self.model.sha256)
    }

    pub(super) fn read_dictionary(&self, root: &Path) -> Result<Vec<u8>, String> {
        read_verified(
            &self.dictionary_path(root)?,
            self.dictionary.size as u64,
            &self.dictionary.sha256,
        )
    }
}

// Hash the same bounded bytes that the recognizer will load.
fn read_verified(path: &Path, size: u64, sha256: &str) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound if path.parent().is_some_and(Path::is_dir) => {
            "OCR_PACK_DAMAGED: installed recognition pack is missing a file".into()
        }
        ErrorKind::NotFound => "OCR_PACK_NOT_INSTALLED: install the recognition pack first".into(),
        _ => io_error(e),
    })?;
    let mut bytes = Vec::new();
    file.take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 != size || encode_hex(&digest_reader(&mut bytes.as_slice())?) != sha256 {
        return Err("OCR_PACK_DAMAGED: recognition pack file size or digest mismatch".into());
    }
    Ok(bytes)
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
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    let _write = PackLease::acquire(pack, root, true)?;
    if !pack.valid(root).await? && !restore_local(pack, root).await? {
        download(pack, root, progress).await?;
    }
    pack.finish_carry(root).await
}

pub(super) async fn import_pending(pack: &Pack, root: &Path) -> Result<(), String> {
    let _write = PackLease::acquire(pack, root, true)?;
    if !pack.pending(root)? {
        return Ok(());
    }
    if !pack.valid(root).await? && !restore_local(pack, root).await? {
        return Err("OCR_PACK_DAMAGED: no verified local copy is available".into());
    }
    pack.finish_carry(root).await
}

pub(super) async fn restore_local(pack: &Pack, root: &Path) -> Result<bool, String> {
    if pack.model_valid(root).await? {
        let staged = stage_dictionary(pack, root, None).await?;
        fs::rename(staged, pack.dictionary_path(root)?)
            .await
            .map_err(io_error)?;
        return Ok(true);
    }
    let siblings = crate::storage_partitions::sibling_partitions(root);
    let mut busy = None;
    for source in siblings.own.into_iter().chain(siblings.shared) {
        match import::adopt(pack, root, &source).await {
            Ok(true) => return Ok(true),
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
    Ok(false)
}

async fn download(
    pack: &Pack,
    root: &Path,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    let work = pack.work(root)?;
    fs::create_dir_all(&work).await.map_err(io_error)?;
    let download = checked(root, work.join("download.onnx"))?;
    checked(root, download.with_extension("download.part"))?;
    let file = VerifiedFile {
        url: &pack.model.url,
        fallback_url: pack.model.fallback_url.as_deref(),
        size_bytes: pack.model.size,
        sha256: &pack.model.sha256,
        kind: ArtifactKind::RecognitionPack,
    };
    if let Some(part) = file.mirror_part(&download) {
        checked(root, part)?;
    }
    download_verified(progress, &file, &download).await?;
    promote(pack, root, &download, None).await
}

// Stage on the destination volume. Always unlink a leftover candidate first:
// writing through a hard link left by a crash would overwrite the source.
async fn stage_dictionary(
    pack: &Pack,
    root: &Path,
    source: Option<&Path>,
) -> Result<PathBuf, String> {
    let work = pack.work(root)?;
    fs::create_dir_all(&work).await.map_err(io_error)?;
    let staged = checked(root, work.join("dictionary.next"))?;
    match fs::remove_file(&staged).await {
        Ok(()) => (),
        Err(e) if e.kind() == ErrorKind::NotFound => (),
        Err(e) => return Err(io_error(e)),
    }
    let mut imported = false;
    if let Some(source) = source {
        let from = pack.dictionary_path(source)?;
        if pack.dictionary_matches(&from).await? {
            if fs::hard_link(&from, &staged).await.is_err() {
                fs::copy(&from, &staged).await.map_err(io_error)?;
            }
            imported = true;
        }
    }
    if !imported {
        fs::write(&staged, pack.embedded_dictionary()?)
            .await
            .map_err(io_error)?;
    }
    if !pack.dictionary_matches(&staged).await? {
        return Err("OCR_PACK_DAMAGED: staged dictionary size or digest mismatch".into());
    }
    Ok(staged)
}

// For a first install the directory rename publishes both files together.
// Existing slots keep recording install intent while repaired under the pack lease.
pub(super) async fn promote(
    pack: &Pack,
    root: &Path,
    verified: &Path,
    source: Option<&Path>,
) -> Result<(), String> {
    let slot = checked(root, pack.slot(root))?;
    let installed = pack.installed(root)?;
    let target = if installed {
        slot.clone()
    } else {
        let candidate = checked(root, pack.work(root)?.join("verified"))?;
        fs::create_dir_all(&candidate).await.map_err(io_error)?;
        candidate
    };
    let dictionary = stage_dictionary(pack, root, source).await?;
    fs::rename(dictionary, checked(root, target.join("dictionary.json"))?)
        .await
        .map_err(io_error)?;
    fs::rename(verified, checked(root, target.join("model.onnx"))?)
        .await
        .map_err(io_error)?;
    if !installed {
        fs::rename(target, slot).await.map_err(io_error)?;
    }
    Ok(())
}

pub(super) async fn repair(pack: &Pack, root: &Path) -> Result<Option<&'static str>, String> {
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
    if !restore_local(pack, root).await? {
        return Ok(Some("needsDownload"));
    }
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
