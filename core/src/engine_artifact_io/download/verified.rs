use super::{download_client, download_part, finish_download, ArtifactKind, DownloadError};
use crate::engine_artifact_io::file_matches_reporting_activity;
use crate::engine_manifest::DownloadArtifact;
use crate::setup_drill::limit;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;
use tokio::fs;

mod source_probe;

pub(crate) async fn download_verified_model(
    progress: &(dyn Fn(String) + Send + Sync),
    artifact: &DownloadArtifact,
    target: &Path,
) -> Result<(), String> {
    let file = VerifiedFile {
        url: &artifact.url,
        fallback_url: artifact.fallback_url.as_deref(),
        size_bytes: artifact.size_bytes,
        sha256: &artifact.sha256,
        kind: ArtifactKind::Model,
    };
    download_verified(progress, &file, target).await
}

pub(crate) struct VerifiedFile<'a> {
    pub url: &'a str,
    pub fallback_url: Option<&'a str>,
    pub size_bytes: u64,
    pub sha256: &'a str,
    pub kind: ArtifactKind,
}

impl VerifiedFile<'_> {
    // Never resume one source's bytes against another URL or artifact version.
    pub(crate) fn mirror_part(&self, target: &Path) -> Option<std::path::PathBuf> {
        let mut source_key = Sha256::new();
        source_key.update(self.sha256.as_bytes());
        source_key.update(self.fallback_url?.as_bytes());
        let source = crate::sha256::encode_hex(&source_key.finalize().into());
        Some(target.with_extension(format!("{}.mirror.part", &source[..32])))
    }
}

pub(crate) async fn download_verified(
    progress: &(dyn Fn(String) + Send + Sync),
    artifact: &VerifiedFile<'_>,
    target: &Path,
) -> Result<(), String> {
    let kind = artifact.kind;
    let (connect, idle) = if artifact.fallback_url.is_some() {
        (
            limit(Duration::from_secs(8)),
            limit(Duration::from_secs(20)),
        )
    } else {
        kind.timeouts()
    };
    let client = download_client(connect, idle)?;
    let primary = target.with_extension("download.part");
    let mirror = artifact.mirror_part(target);
    let backup = artifact.fallback_url.zip(mirror.as_deref());
    let mut first = (artifact.url, primary.as_path());
    let mut second = backup;
    if let Some((url, part)) = backup {
        let (primary_bytes, mirror_bytes) =
            tokio::join!(partial_size(&primary), partial_size(part));
        if matches!(kind, ArtifactKind::Model)
            && primary_bytes != artifact.size_bytes
            && (mirror_bytes == artifact.size_bytes
                || source_probe::prefer_mirror(
                    &client,
                    artifact.url,
                    url,
                    artifact.size_bytes,
                    primary_bytes,
                    mirror_bytes,
                )
                .await)
        {
            first = (url, part);
            second = Some((artifact.url, primary.as_path()));
            progress(format!("{} download trying another source.", kind.label()));
        }
    }
    let with_backup = second.is_some();
    let (first_url, first_part) = first;
    let expected_size = Some(artifact.size_bytes);
    let initial_size = if with_backup {
        partial_size(first_part).await
    } else {
        0
    };
    let mut result = download_part(
        &client,
        progress,
        first_url,
        first_part,
        expected_size,
        kind,
        if with_backup {
            1
        } else {
            super::DOWNLOAD_ATTEMPTS
        },
    )
    .await;
    let resume_first = with_backup
        && matches!(result, Err(DownloadError::Retry(_)))
        && partial_size(first_part).await > initial_size;
    if resume_first {
        progress(format!("{} download reconnecting.", kind.label()));
        result = download_part(
            &client,
            progress,
            first_url,
            first_part,
            expected_size,
            kind,
            1,
        )
        .await;
    }
    let result = match result {
        Ok(()) => verify_part(progress, first_part, artifact).await,
        Err(error) => Err(error),
    };
    match result {
        Ok(()) => {
            finish_download(first_part, target, kind).await?;
            if let Some((_, other_part)) = second {
                remove_abandoned_partial(other_part).await;
            }
            Ok(())
        }
        Err(DownloadError::Stop(message)) => Err(message),
        Err(error) => {
            let Some((url, part)) = second else {
                return Err(error.message());
            };
            progress(format!("{} download trying another source.", kind.label()));
            download_part(
                &client,
                progress,
                url,
                part,
                expected_size,
                kind,
                if resume_first { 1 } else { 2 },
            )
            .await
            .map_err(DownloadError::message)?;
            verify_part(progress, part, artifact)
                .await
                .map_err(DownloadError::message)?;
            finish_download(part, target, kind).await?;
            remove_abandoned_partial(first_part).await;
            Ok(())
        }
    }
}

async fn remove_abandoned_partial(part: &Path) {
    if let Err(error) = fs::remove_file(part).await {
        if error.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!("Could not remove abandoned download partial: {error}");
        }
    }
}

async fn partial_size(part: &Path) -> u64 {
    fs::metadata(part)
        .await
        .map_or(0, |metadata| metadata.len())
}

async fn verify_part(
    progress: &(dyn Fn(String) + Send + Sync),
    part: &Path,
    artifact: &VerifiedFile<'_>,
) -> Result<(), DownloadError> {
    if matches!(artifact.kind, ArtifactKind::Model) {
        progress("Verifying the HY-MT model...".into());
    }
    if file_matches_reporting_activity(part, artifact.size_bytes, artifact.sha256, progress)
        .await
        .map_err(DownloadError::Stop)?
    {
        return Ok(());
    }
    fs::remove_file(part)
        .await
        .map_err(|error| DownloadError::Stop(format!("ENGINE_PARTIAL_RESET: {error}")))?;
    let reason = match artifact.kind {
        #[cfg(feature = "ppocr")]
        ArtifactKind::RecognitionPack => {
            "OCR_PACK_DAMAGED: downloaded recognition model digest mismatch"
        }
        _ => "ENGINE_MODEL_INTEGRITY_MISMATCH: retry Install / Repair",
    };
    Err(DownloadError::Unavailable(reason.into()))
}
