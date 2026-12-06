use crate::sha256::{digest_reader, encode_hex};
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

// Keep the native SHA implementation on its blocking thread. Report the bytes
// passed to that same hash, with at most 20 updates per model.
struct MeasuredFile {
    file: File,
    bytes: u64,
    size: u64,
    percent: u64,
    updates: tokio::sync::mpsc::UnboundedSender<u64>,
}

impl Read for MeasuredFile {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let n = self.file.read(buffer)?;
        self.bytes += n as u64;
        let percent = (self.bytes.saturating_mul(100) / self.size.max(1)).min(100);
        if percent / 5 > self.percent / 5 {
            self.percent = percent;
            let _ = self.updates.send(percent);
        }
        Ok(n)
    }
}

pub(crate) async fn file_matches_with_progress(
    path: &Path,
    size: u64,
    hash: &str,
    mut report: impl FnMut(u64),
) -> Result<bool, String> {
    let path = path.to_owned();
    let (updates, mut received) = tokio::sync::mpsc::unbounded_channel();
    let task = tokio::task::spawn_blocking(move || {
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("HASH_OPEN: {error}")),
        };
        if file
            .metadata()
            .map_err(|e| format!("HASH_METADATA: {e}"))?
            .len()
            != size
        {
            return Ok(None);
        }
        let mut reader = MeasuredFile {
            file,
            bytes: 0,
            size,
            percent: 0,
            updates,
        };
        digest_reader(&mut reader).map(|digest| Some(encode_hex(&digest)))
    });
    while let Some(percent) = received.recv().await {
        report(percent);
    }
    let digest = task
        .await
        .map_err(|error| format!("ENGINE_VERIFY_TASK: {error}"))??;
    Ok(digest.is_some_and(|digest| digest.eq_ignore_ascii_case(hash)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn progress_measures_the_file_read_for_the_verified_digest() {
        let path = std::env::temp_dir().join(format!("core-model-progress-{}", std::process::id()));
        std::fs::write(&path, vec![37; 9 * 1024 * 1024]).unwrap();
        let size = path.metadata().unwrap().len();
        let expected = crate::sha256::digest_file_hex(&path).unwrap();
        let mut values = Vec::new();
        assert!(
            file_matches_with_progress(&path, size, &expected, |n| values.push(n))
                .await
                .unwrap()
        );
        assert_eq!(values.last(), Some(&100));
        assert!(values.iter().any(|&n| n > 0 && n < 100));
        assert!(values.windows(2).all(|w| w[0] < w[1]));
        assert!(!file_matches_with_progress(&path, size, "wrong", |_| {})
            .await
            .unwrap());
        std::fs::remove_file(path).unwrap();
    }
}
