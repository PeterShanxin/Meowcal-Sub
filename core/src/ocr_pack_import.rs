use super::storage::{checked, io_error, promote};
use super::{Pack, PackLease, PACKS};
use crate::engine_import_sources::{link_candidate, promote_import};
use crate::storage::Lease;
use std::path::Path;
use std::time::Duration;
use tokio::fs;

const CARRY: &str = "ocr-packs/.carry";

impl Pack {
    pub(super) fn pending(&self, root: &Path) -> Result<bool, String> {
        checked(root, root.join(CARRY).join(self.identity_name()))?
            .try_exists()
            .map_err(io_error)
    }

    pub(super) async fn finish_carry(&self, root: &Path) -> Result<(), String> {
        let path = checked(root, root.join(CARRY).join(self.identity_name()))?;
        match fs::remove_file(path).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(io_error(e)),
        }
    }
}

// Snapshot the previous install choices once. Pending markers survive a
// failed import or a crash. Removing a pack also clears its pending marker.
pub(super) async fn snapshot(
    root: &Path,
    packs: &[Pack],
    create_empty: bool,
) -> Result<bool, String> {
    let marker = checked(root, root.join(CARRY))?;
    if marker.try_exists().map_err(io_error)? {
        return Ok(true);
    }
    let mut previous = None;
    for sibling in crate::storage_partitions::sibling_partitions(root).own {
        if checked(&sibling, sibling.join(CARRY))?
            .try_exists()
            .map_err(io_error)?
        {
            previous = Some(sibling);
            break;
        }
    }
    if previous.is_none() && !create_empty {
        return Ok(false);
    }
    checked(root, root.join("assets.lock"))?;
    let _partition = Lease::acquire(root, false, Duration::ZERO).await?;
    let dir = root.join("ocr-packs");
    checked(root, dir.join("assets.lock"))?;
    let _prepare = Lease::acquire(&dir, true, Duration::from_secs(3)).await?;
    if marker.try_exists().map_err(io_error)? {
        return Ok(true);
    }
    let candidate = checked(root, dir.join(".carry-next"))?;
    if candidate.try_exists().map_err(io_error)? {
        fs::remove_dir_all(&candidate).await.map_err(io_error)?;
    }
    fs::create_dir(&candidate).await.map_err(io_error)?;
    if let Some(source) = previous {
        checked(&source, source.join("assets.lock"))?;
        let _source = Lease::acquire(&source, false, Duration::ZERO).await?;
        if !checked(&source, source.join(CARRY))?
            .try_exists()
            .map_err(io_error)?
        {
            return Err("OCR_PACK_STORAGE: previous partition changed during carry-forward".into());
        }
        for pack in packs {
            let _reader = PackLease::acquire(pack, &source, false)?;
            if pack.installed(&source)? || pack.pending(&source)? {
                fs::File::create_new(candidate.join(pack.identity_name()))
                    .await
                    .map_err(io_error)?;
            }
        }
    }
    fs::rename(candidate, marker).await.map_err(io_error)?;
    Ok(true)
}

pub(crate) async fn prepare(root: &Path) -> Result<(), String> {
    prepare_packs(root, &PACKS).await
}

pub(super) async fn prepare_packs(root: &Path, packs: &[Pack]) -> Result<(), String> {
    let mut result = carry_forward(root, packs).await;
    for pack in packs {
        result = result.and(backfill_dictionary(root, pack).await);
    }
    result
}

// Core 0.3.0 slots contain only the model, including when this binary opens
// the same version partition. Their dictionaries can be restored offline.
async fn backfill_dictionary(root: &Path, pack: &Pack) -> Result<(), String> {
    if pack.installed(root)? && !pack.dictionary_path(root)?.try_exists().map_err(io_error)? {
        super::storage::repair(pack, root).await?;
    }
    Ok(())
}

pub(super) async fn carry_forward(root: &Path, packs: &[Pack]) -> Result<(), String> {
    if !snapshot(root, packs, false).await? {
        return Ok(());
    }
    let mut result = Ok(());
    for pack in packs {
        if pack.pending(root)? {
            if let Err(e) = super::storage::import_pending(pack, root).await {
                result = Err(e);
            }
        }
    }
    result
}

pub(super) async fn adopt(pack: &Pack, root: &Path, source: &Path) -> Result<bool, String> {
    if !pack.installed(source)? {
        return Ok(false);
    }
    let _source = PackLease::acquire(pack, source, false)?;
    if !pack.model_valid(source).await? {
        return Ok(false);
    }
    let from = pack.slot(source).join("model.onnx");
    let target = checked(root, pack.work(root)?.join("import.onnx"))?;
    // A crash can leave a hard link here. Never copy over a linked candidate.
    let part = checked(root, target.with_extension("import-part"))?;
    if part.try_exists().map_err(io_error)? {
        fs::remove_file(part).await.map_err(io_error)?;
    }
    let linked = link_candidate(&from, &target).await;
    finish_import(pack, root, source, &target, linked).await?;
    Ok(true)
}

pub(super) async fn finish_import(
    pack: &Pack,
    root: &Path,
    source: &Path,
    target: &Path,
    linked: bool,
) -> Result<(), String> {
    let model = checked(source, pack.slot(source).join("model.onnx"))?;
    promote_import(&model, target, pack.model.size, &pack.model.sha256, linked).await?;
    promote(pack, root, target, Some(source)).await
}
