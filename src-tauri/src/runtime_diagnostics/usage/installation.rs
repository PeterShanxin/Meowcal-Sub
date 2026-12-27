//! Random, installation-local counting scope. No hardware or account identifiers.
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Installation {
    pub month: String,
    pub id: Uuid,
}

pub(super) fn rotate(current: &mut Option<Installation>, now: Duration) {
    let Some(time) = SystemTime::UNIX_EPOCH.checked_add(now) else {
        return;
    };
    let month = chrono::DateTime::<chrono::Utc>::from(time)
        .format("%Y-%m")
        .to_string();
    if current.as_ref().is_none_or(|id| id.month != month) {
        *current = Some(Installation {
            month,
            id: Uuid::new_v4(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_changes_only_at_utc_month_boundary() {
        let mut current = None;
        let end = Duration::from_secs(
            chrono::DateTime::parse_from_rfc3339("2026-12-31T23:59:59Z")
                .unwrap()
                .timestamp() as u64,
        );
        rotate(&mut current, end);
        let first = current.clone().unwrap();
        rotate(&mut current, end);
        assert_eq!(current.as_ref(), Some(&first));
        rotate(&mut current, end + Duration::from_secs(1));
        let second = current.unwrap();
        assert_eq!(second.month, "2027-01");
        assert_ne!(first.id, second.id);
    }
}
