use super::{
    download_client, download_part, finish_download, partial_size, Artifact, ArtifactKind,
    DownloadError,
};
use crate::busy_file;
use crate::engine_artifact_io::file_matches_reporting_activity;
use crate::engine_manifest::DownloadArtifact;
use crate::setup_drill::limit;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;

mod source_probe;

/// How often one download may leave a slow source for the other.
const SLOW_MOVES: usize = 4;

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

/// One address of the file and the partial file that only it may continue.
#[derive(Clone, Copy)]
struct Source<'a> {
    url: &'a str,
    part: &'a Path,
    /// How slow it was when Setup left it.
    pace: Option<source_probe::Sample>,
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
    let mut source = Source {
        url: artifact.url,
        part: &primary,
        pace: None,
    };
    let mut other = artifact
        .fallback_url
        .zip(mirror.as_deref())
        .map(|(url, part)| Source {
            url,
            part,
            pace: None,
        });
    let size = artifact.size_bytes;
    let switching = || progress(format!("{} download trying another source.", kind.label()));
    if let Some(backup) = other.as_mut() {
        let (primary_bytes, mirror_bytes) =
            tokio::join!(partial_size(source.part), partial_size(backup.part));
        if matches!(kind, ArtifactKind::Model)
            && primary_bytes != size
            && (mirror_bytes == size
                || source_probe::prefer_mirror(
                    &client,
                    source.url,
                    backup.url,
                    size,
                    primary_bytes,
                    mirror_bytes,
                )
                .await)
        {
            std::mem::swap(&mut source, backup);
            switching();
        }
    }
    let mut slow_moves = SLOW_MOVES;
    let mut other_failure = None;
    loop {
        // A source that has not failed yet is a way out.
        let way_out = other.filter(|_| other_failure.is_none());
        let attempts = match (way_out, other) {
            (Some(_), _) => 1,
            (None, Some(_)) => 2,
            (None, None) => super::DOWNLOAD_ATTEMPTS,
        };
        let outpaced = async {
            match way_out.filter(|_| slow_moves > 0) {
                Some(other) => source_probe::outpaced(&client, source.part, other, size).await,
                None => std::future::pending().await,
            }
        };
        let result = tokio::select! {
            biased;
            result = download_part(
                &client, progress, source.url, source.part, Some(size), kind, attempts,
            ) => Ok(result),
            pace = outpaced => Err(pace),
        };
        let result = match result {
            Ok(Ok(())) => Ok(verify_part(progress, source, artifact).await),
            other => other,
        };
        match result {
            Ok(Ok(())) => break,
            Ok(Err(DownloadError::Stop(message))) => return Err(message),
            Ok(Err(error)) if way_out.is_none() => {
                // The app names both sources, so the user knows what was tried.
                let earlier = other_failure.map_or(String::new(), |earlier| format!("; {earlier}"));
                return Err(error.message() + &earlier);
            }
            Ok(Err(error)) => other_failure = Some(error.message()),
            Err(pace) => {
                source.pace = Some(pace);
                slow_moves -= 1;
                // The last write of the source that was left can still be on its
                // way to the disk, and Setup may come back to that file.
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
        if let Some(next) = other.as_mut() {
            std::mem::swap(&mut source, next);
        }
        switching();
    }
    finish_download(source.part, target, kind).await?;
    if let Some(other) = other {
        remove_abandoned_partial(other.part).await;
    }
    Ok(())
}

async fn remove_abandoned_partial(part: &Path) {
    if let Err(error) = busy_file::remove_file(part).await {
        if error.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!("Could not remove abandoned download partial: {error}");
        }
    }
}

async fn verify_part(
    progress: &(dyn Fn(String) + Send + Sync),
    source: Source<'_>,
    artifact: &VerifiedFile<'_>,
) -> Result<(), DownloadError> {
    if matches!(artifact.kind, ArtifactKind::Model) {
        progress("Verifying the HY-MT model...".into());
    }
    busy_file::readable(source.part)
        .await
        .map_err(DownloadError::Stop)?;
    if file_matches_reporting_activity(source.part, artifact.size_bytes, artifact.sha256, progress)
        .await
        .map_err(DownloadError::Stop)?
    {
        return Ok(());
    }
    busy_file::remove_file(source.part)
        .await
        .map_err(|error| DownloadError::Stop(busy_file::failure("ENGINE_PARTIAL_RESET", &error)))?;
    let code = match artifact.kind {
        #[cfg(feature = "ppocr")]
        ArtifactKind::RecognitionPack => "OCR_PACK_DAMAGED",
        _ => "ENGINE_MODEL_INTEGRITY_MISMATCH",
    };
    Err(DownloadError::Unavailable(format!(
        "{code}: {}: the downloaded file is damaged",
        Artifact::new(artifact.kind.label(), source.url).answered_by(None)
    )))
}
