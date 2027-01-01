//! Read legacy records to scrub their identifier; never create or send one.
use super::summary::CODES;
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Installation {
    pub month: String,
    pub id: Uuid,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Contribution {
    pub day: String,
    pub first_day: bool,
    pub first_month: bool,
    pub day_errors: Vec<String>,
    pub month_errors: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Period {
    name: String,
    errors: u8,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct CountingPeriods {
    day: Option<Period>,
    month: Option<Period>,
}

pub(super) fn utc_day(now: Duration) -> Option<String> {
    let time = SystemTime::UNIX_EPOCH.checked_add(now)?;
    Some(
        chrono::DateTime::<chrono::Utc>::from(time)
            .format("%Y-%m-%d")
            .to_string(),
    )
}

fn mask(codes: &[String]) -> u8 {
    CODES.iter().enumerate().fold(0, |mask, (i, code)| {
        mask | if codes.iter().any(|v| v.as_str() == *code) {
            1 << i
        } else {
            0
        }
    })
}

fn new_in_period(period: Option<&Period>, name: &str, codes: &[String]) -> (bool, Vec<String>) {
    let first = period.is_none_or(|old| old.name.as_str() < name);
    let seen = match period {
        Some(old) if old.name.as_str() > name => u8::MAX, // Never re-count when the clock moves backward.
        Some(old) if !first => old.errors,
        _ => 0,
    };
    let new = mask(codes) & !seen;
    (
        first,
        CODES
            .iter()
            .enumerate()
            .filter(|(i, _)| new & (1 << *i) != 0)
            .map(|(_, code)| (*code).to_owned())
            .collect(),
    )
}

fn reserve_period(period: &mut Option<Period>, name: &str, codes: &[String]) {
    if period.as_ref().is_some_and(|old| old.name.as_str() > name) {
        return;
    }
    let before = period
        .as_ref()
        .filter(|old| old.name == name)
        .map_or(0, |old| old.errors);
    *period = Some(Period {
        name: name.into(),
        errors: before | mask(codes),
    });
}

impl Contribution {
    // Use a maximum-size placeholder while selecting rows; actual disclosed
    // error flags are derived only from the selected rows, never discarded rows.
    pub fn placeholder(day: String) -> Self {
        let errors: Vec<String> = CODES.iter().map(|code| (*code).to_owned()).collect();
        Self {
            day,
            first_day: false,
            first_month: false,
            day_errors: errors.clone(),
            month_errors: errors,
        }
    }
}

impl CountingPeriods {
    pub fn propose(&self, day: String, errors: &[String]) -> Option<Contribution> {
        let month = day.get(..7)?;
        let (first_day, day_errors) = new_in_period(self.day.as_ref(), &day, errors);
        let (first_month, month_errors) = new_in_period(self.month.as_ref(), month, errors);
        Some(Contribution {
            day,
            first_day,
            first_month,
            day_errors,
            month_errors,
        })
    }

    // Persist the contribution at reservation, before the request can leave.
    // An ambiguous loss can under-count, but cannot reissue a first marker.
    pub fn reserve(&mut self, contribution: &Contribution) {
        if let Some(month) = contribution.day.get(..7) {
            reserve_period(&mut self.day, &contribution.day, &contribution.day_errors);
            reserve_period(&mut self.month, month, &contribution.month_errors);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_does_not_spend_first_flags_and_periods_roll_independently() {
        let mut periods = CountingPeriods::default();
        let errors = vec!["OCR_FAILED".to_owned()];
        let first = periods.propose("2026-12-31".into(), &errors).unwrap();
        assert!(first.first_day && first.first_month);
        assert_eq!(first.day_errors, errors);
        assert_eq!(first, periods.propose(first.day.clone(), &errors).unwrap());
        periods.reserve(&first);
        let repeated = periods.propose(first.day.clone(), &errors).unwrap();
        assert!(!repeated.first_day && !repeated.first_month);
        assert!(repeated.day_errors.is_empty() && repeated.month_errors.is_empty());
        let january = periods.propose("2027-01-01".into(), &errors).unwrap();
        assert!(january.first_day && january.first_month);
        periods.reserve(&january);
        let tomorrow = periods.propose("2027-01-02".into(), &errors).unwrap();
        assert!(tomorrow.first_day && !tomorrow.first_month);
        assert_eq!(tomorrow.day_errors, errors);
        assert!(tomorrow.month_errors.is_empty());
        periods.reserve(&tomorrow);
        let earlier = periods.propose("2026-12-31".into(), &errors).unwrap();
        assert!(!earlier.first_day && !earlier.first_month);
        assert!(earlier.day_errors.is_empty() && earlier.month_errors.is_empty());
    }
}
