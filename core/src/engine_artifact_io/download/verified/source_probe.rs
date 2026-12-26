use super::{partial_size, Source};
use reqwest::{header, Client, StatusCode};
use std::path::Path;
use std::time::Duration;
use tokio::time::{timeout_at, Instant};

const WINDOW: Duration = crate::setup_drill::limit(Duration::from_secs(8));
const SAMPLE_LIMIT: u64 = 512 * 1024;
const MIN_SAMPLE: u64 = 64 * 1024;
const PACE_WINDOW: Duration = crate::setup_drill::limit(Duration::from_secs(20));
/// Below this rate the model needs more than two hours.
const SLOW_BYTES_PER_SECOND: u64 = 128 * 1024;

#[derive(Clone, Copy)]
pub(super) struct Sample {
    bytes: u64,
    elapsed: Duration,
    ranged: bool,
}

pub(super) async fn prefer_mirror(
    client: &Client,
    primary: &str,
    mirror: &str,
    size: u64,
    primary_partial: u64,
    mirror_partial: u64,
) -> bool {
    // For a small artifact, the extra requests would save less than they cost.
    if size < SAMPLE_LIMIT * 2 {
        return false;
    }
    let (primary, mirror) = tokio::join!(probe(client, primary, size), probe(client, mirror, size));
    faster_mirror(primary, mirror, size, primary_partial, mirror_partial)
}

/// Returns the pace of the running download once it is slow and the other source
/// would finish the file sooner, counting what each has already saved.
pub(super) async fn outpaced(client: &Client, part: &Path, other: Source<'_>, size: u64) -> Sample {
    if size < SAMPLE_LIMIT * 2 {
        return std::future::pending().await;
    }
    let mut window = PACE_WINDOW;
    loop {
        let Some(slow) = slow_pace(part, window).await else {
            window = PACE_WINDOW;
            continue;
        };
        let sample = probe(client, other.url, size)
            .await
            .map(|sample| other.pace.map_or(sample, |pace| slower(sample, pace)));
        let other_saved = partial_size(other.part).await;
        let loses = |pace, saved| faster_mirror(Some(pace), sample, size, saved, other_saved);
        if loses(slow, partial_size(part).await) {
            // An outage makes every source look slow, but the sample came after
            // it. Compare again with what this source delivers now.
            if let Some(now) = slow_pace(part, PACE_WINDOW / 4).await {
                if loses(now, partial_size(part).await) {
                    return now;
                }
            }
        }
        // On a slow connection, repeated samples would only take from the download.
        window = (window * 2).min(PACE_WINDOW * 8);
    }
}

/// What the running download delivered in `window`, or `None` unless it is slow.
async fn slow_pace(part: &Path, window: Duration) -> Option<Sample> {
    let before = partial_size(part).await;
    let started = Instant::now();
    tokio::time::sleep(window).await;
    let elapsed = started.elapsed();
    // A smaller file means that the source started over, and a late timer that
    // the PC slept. Neither says how fast the source is.
    let bytes = partial_size(part).await.checked_sub(before)?;
    let slow = bytes < SLOW_BYTES_PER_SECOND * elapsed.as_millis() as u64 / 1000;
    (slow && elapsed <= window * 2).then_some(Sample {
        bytes: bytes.max(1),
        elapsed,
        ranged: true,
    })
}

/// A sample shows how a source starts. One that was slow for longer than that
/// is not faster now.
fn slower(sample: Sample, pace: Sample) -> Sample {
    let seconds = pace.elapsed.as_secs_f64() * sample.bytes as f64 / pace.bytes as f64;
    Sample {
        elapsed: sample.elapsed.max(Duration::from_secs_f64(seconds)),
        ..sample
    }
}

fn faster_mirror(
    primary: Option<Sample>,
    mirror: Option<Sample>,
    size: u64,
    primary_partial: u64,
    mirror_partial: u64,
) -> bool {
    let Some(mirror) = mirror else { return false };
    let Some(primary) = primary else { return true };
    // Count only the independent partial the chosen server can actually resume.
    // Prefer the primary on close measurements or an undersampled mirror.
    if mirror.bytes < MIN_SAMPLE {
        return false;
    }
    estimated_seconds(&mirror, size, mirror_partial) * 1.25
        < estimated_seconds(&primary, size, primary_partial)
}

fn estimated_seconds(sample: &Sample, size: u64, partial: u64) -> f64 {
    let remaining = size.saturating_sub(if sample.ranged { partial } else { 0 });
    remaining as f64 * sample.elapsed.as_secs_f64() / sample.bytes as f64
}

async fn probe(client: &Client, url: &str, size: u64) -> Option<Sample> {
    let started = Instant::now();
    let deadline = started + WINDOW;
    let mut response = timeout_at(
        deadline,
        client
            .get(url)
            .header(header::RANGE, format!("bytes=0-{}", SAMPLE_LIMIT - 1))
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    let ranged = match response.status() {
        StatusCode::PARTIAL_CONTENT => {
            let expected = format!("bytes 0-{}/{size}", SAMPLE_LIMIT - 1);
            if response
                .headers()
                .get(header::CONTENT_RANGE)?
                .to_str()
                .ok()?
                != expected
            {
                return None;
            }
            true
        }
        StatusCode::OK
            if response
                .content_length()
                .is_none_or(|length| length == size) =>
        {
            false
        }
        _ => return None,
    };
    let mut bytes = 0;
    while bytes < SAMPLE_LIMIT {
        match timeout_at(deadline, response.chunk()).await {
            Ok(Ok(Some(chunk))) => bytes += (chunk.len() as u64).min(SAMPLE_LIMIT - bytes),
            _ => break,
        }
    }
    (bytes > 0).then(|| Sample {
        bytes,
        elapsed: started.elapsed(),
        ranged,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn probe_distinguishes_ignored_range_and_wrong_artifact_size() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let size = SAMPLE_LIMIT * 2;
        let client = Client::new();
        for (headers, expected) in [
            (format!("200 OK\r\nContent-Length: {size}"), Some(false)),
            (
                format!("206 Partial Content\r\nContent-Length: {SAMPLE_LIMIT}\r\nContent-Range: bytes 0-{}/{size}", SAMPLE_LIMIT - 1),
                Some(true),
            ),
            (
                format!("206 Partial Content\r\nContent-Length: {SAMPLE_LIMIT}\r\nContent-Range: bytes 0-{}/{}", SAMPLE_LIMIT - 1, size + 1),
                None,
            ),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                stream.set_write_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut request = String::new();
                let mut reader = BufReader::new(&stream);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    request.push_str(&line);
                }
                assert!(request.to_ascii_lowercase().contains("range: bytes=0-524287"));
                write!(stream, "HTTP/1.1 {headers}\r\nConnection: close\r\n\r\n").unwrap();
                let _ = stream.write_all(&vec![b'x'; SAMPLE_LIMIT as usize]);
            });
            assert_eq!(probe(&client, &url, size).await.map(|sample| sample.ranged), expected);
            server.join().unwrap();
        }
    }

    fn sample(ms: u64, ranged: bool) -> Option<Sample> {
        Some(Sample {
            bytes: SAMPLE_LIMIT,
            elapsed: Duration::from_millis(ms),
            ranged,
        })
    }

    #[test]
    fn unavailable_primary_selects_working_mirror() {
        assert!(faster_mirror(None, sample(500, true), 100_000_000, 0, 0));
        assert!(!faster_mirror(sample(500, true), None, 100_000_000, 0, 0));
    }

    #[test]
    fn a_trickling_primary_loses_to_a_measured_mirror_only() {
        let trickle = || {
            Some(Sample {
                bytes: 1_000,
                ..sample(8_000, true).unwrap()
            })
        };
        assert!(faster_mirror(
            trickle(),
            sample(500, true),
            100_000_000,
            0,
            0
        ));
        assert!(!faster_mirror(trickle(), trickle(), 100_000_000, 0, 0));
    }

    #[test]
    fn chooses_clear_gain_but_prefers_existing_resumable_work() {
        assert!(faster_mirror(
            sample(1_500, true),
            sample(500, true),
            100_000_000,
            0,
            0
        ));
        assert!(!faster_mirror(
            sample(1_500, true),
            sample(500, true),
            100_000_000,
            80_000_000,
            0
        ));
        assert!(faster_mirror(
            sample(1_500, false),
            sample(500, true),
            100_000_000,
            80_000_000,
            0
        ));
        assert!(!faster_mirror(
            sample(550, true),
            sample(500, true),
            100_000_000,
            0,
            0
        ));
    }
}
