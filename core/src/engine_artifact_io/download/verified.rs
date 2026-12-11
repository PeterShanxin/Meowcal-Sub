use super::{download_client, download_part, finish_download, ArtifactKind, DownloadError};
use crate::engine_artifact_io::file_matches;
use crate::engine_manifest::DownloadArtifact;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;
use tokio::fs;

pub(crate) async fn download_verified_model(
    progress: &(dyn Fn(String) + Send + Sync),
    artifact: &DownloadArtifact,
    target: &Path,
) -> Result<(), String> {
    let kind = ArtifactKind::Model;
    let (connect, idle) = if artifact.fallback_url.is_some() {
        (Duration::from_secs(8), Duration::from_secs(20))
    } else {
        kind.timeouts()
    };
    let client = download_client(connect, idle)?;
    let primary = target.with_extension("download.part");
    let with_backup = artifact.fallback_url.is_some();
    let expected_size = Some(artifact.size_bytes);
    let initial_size = if with_backup {
        partial_size(&primary).await
    } else {
        0
    };
    let mut result = download_part(
        &client,
        progress,
        &artifact.url,
        &primary,
        expected_size,
        kind,
        if with_backup {
            1
        } else {
            super::DOWNLOAD_ATTEMPTS
        },
    )
    .await;
    let resume_primary = with_backup
        && matches!(result, Err(DownloadError::Retry(_)))
        && partial_size(&primary).await > initial_size;
    if resume_primary {
        progress("Model download reconnecting.".into());
        result = download_part(
            &client,
            progress,
            &artifact.url,
            &primary,
            expected_size,
            kind,
            1,
        )
        .await;
    }
    let result = match result {
        Ok(()) => verify_part(progress, &primary, artifact).await,
        Err(error) => Err(error),
    };
    match result {
        Ok(()) => finish_download(&primary, target, kind).await,
        Err(DownloadError::Stop(message)) => Err(message),
        Err(error) => {
            let Some(url) = artifact.fallback_url.as_deref() else {
                return Err(error.message());
            };
            progress("Model download trying another source.".into());
            // A mirror's partial is never reused by another URL or artifact version.
            let mut source_key = Sha256::new();
            source_key.update(artifact.sha256.as_bytes());
            source_key.update(url.as_bytes());
            let source = crate::sha256::encode_hex(&source_key.finalize().into());
            let part = target.with_extension(format!("{}.mirror.part", &source[..32]));
            download_part(
                &client,
                progress,
                url,
                &part,
                expected_size,
                kind,
                if resume_primary { 1 } else { 2 },
            )
            .await
            .map_err(DownloadError::message)?;
            verify_part(progress, &part, artifact)
                .await
                .map_err(DownloadError::message)?;
            finish_download(&part, target, kind).await?;
            if let Err(error) = fs::remove_file(&primary).await {
                if error.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!("Could not remove abandoned primary model partial: {error}");
                }
            }
            Ok(())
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
    artifact: &DownloadArtifact,
) -> Result<(), DownloadError> {
    progress("Verifying the HY-MT model...".into());
    if file_matches(part, artifact.size_bytes, &artifact.sha256)
        .await
        .map_err(DownloadError::Stop)?
    {
        return Ok(());
    }
    fs::remove_file(part)
        .await
        .map_err(|error| DownloadError::Stop(format!("ENGINE_PARTIAL_RESET: {error}")))?;
    Err(DownloadError::Unavailable(
        "ENGINE_MODEL_INTEGRITY_MISMATCH: retry Install / Repair".into(),
    ))
}
