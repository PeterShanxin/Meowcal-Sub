use std::time::{Duration, Instant};

const SAMPLE_INTERVAL: Duration = Duration::from_secs(2);

pub(super) struct DownloadEstimate {
    sampled_at: Instant,
    sampled_bytes: u64,
    bytes_per_second: Option<f64>,
}

impl DownloadEstimate {
    pub(super) fn new(written: u64, now: Instant) -> Self {
        Self {
            sampled_at: now,
            sampled_bytes: written,
            bytes_per_second: None,
        }
    }

    pub(super) fn sample(&mut self, written: u64, now: Instant) -> bool {
        let elapsed = now.duration_since(self.sampled_at);
        if elapsed < SAMPLE_INTERVAL || written <= self.sampled_bytes {
            return false;
        }
        let rate = (written - self.sampled_bytes) as f64 / elapsed.as_secs_f64();
        self.bytes_per_second = Some(
            self.bytes_per_second
                .map_or(rate, |previous| 0.75 * previous + 0.25 * rate),
        );
        self.sampled_bytes = written;
        self.sampled_at = now;
        true
    }

    pub(super) fn remaining_seconds(&self, total: Option<u64>, written: u64) -> Option<u64> {
        let remaining = total?.checked_sub(written)?;
        if remaining == 0 {
            return None;
        }
        let seconds = (remaining as f64 / self.bytes_per_second?).ceil() as u64;
        (1..=86_400).contains(&seconds).then_some(seconds)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimate_waits_for_real_bytes_and_ignores_the_resume_offset() {
        let now = Instant::now();
        let mut estimate = DownloadEstimate::new(800, now);
        assert!(!estimate.sample(810, now + Duration::from_secs(1)));
        assert_eq!(estimate.remaining_seconds(Some(1_000), 810), None);
        assert!(estimate.sample(820, now + Duration::from_secs(2)));
        assert_eq!(estimate.remaining_seconds(Some(1_000), 820), Some(18));
        assert_eq!(estimate.remaining_seconds(None, 820), None);
        assert_eq!(estimate.remaining_seconds(Some(1_000), 1_000), None);
    }

    #[test]
    fn a_burst_only_partly_changes_the_smoothed_rate() {
        let now = Instant::now();
        let mut estimate = DownloadEstimate::new(0, now);
        assert!(estimate.sample(20, now + Duration::from_secs(2)));
        assert!(estimate.sample(100, now + Duration::from_secs(4)));
        assert_eq!(estimate.remaining_seconds(Some(800), 100), Some(40));
    }
}
