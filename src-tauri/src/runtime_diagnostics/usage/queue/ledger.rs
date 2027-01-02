use super::super::installation::utc_day;
use super::{
    digest, Batch, Contribution, CountingPeriods, Details, Ledger, Pending, Records, Surface,
    Theme, Unsaved, DAY, TERMS,
};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

impl Ledger {
    // Preserve choice/notice state, discard any obsolete ID and its queued
    // data before any preview/reserve so they cannot be transmitted or re-keyed.
    pub(super) fn scrub_legacy(&mut self) {
        if self.installation.take().is_some()
            || self
                .pending
                .as_ref()
                .is_some_and(|p| p.installation.is_some())
        {
            self.pending = None;
            self.eligible.clear();
        }
    }

    /// Whether `surface` still has the question for this profile. Setup asks who never
    /// answered. Home asks once more, also who answered off in an earlier version.
    pub(in crate::runtime_diagnostics::usage) fn asks(&self, surface: Surface) -> bool {
        !self.installation_notice_seen
            && match surface {
                Surface::Setup => self.choice.is_none(),
                Surface::Home => self.choice != Some(true),
            }
    }

    pub(in crate::runtime_diagnostics::usage) fn choose(&mut self, enabled: bool) {
        self.choice = Some(enabled);
        // An answer given in this version is final: nothing asks again.
        self.installation_notice_seen = true;
        if enabled {
            if self.agreed_terms < TERMS {
                self.pending = None;
                self.eligible.clear();
                self.enabled_since = Some(SystemTime::now());
            }
            self.installation_consent = true;
            self.agreed_terms = TERMS;
            self.enabled_since.get_or_insert_with(SystemTime::now);
        } else {
            self.installation_consent = false;
            self.agreed_terms = 0;
            self.installation = None;
            // Turning off clears local counting state; a later re-enable may
            // contribute again, which is why published counts are estimates.
            self.periods = CountingPeriods::default();
            self.enabled_since = None;
            self.pending = None;
            self.eligible.clear();
        }
    }

    pub(super) fn due(&self, now: Duration) -> bool {
        self.choice == Some(true)
            && self
                .last_attempt
                .is_none_or(|last| now.saturating_sub(last) >= DAY)
    }

    fn settle(&mut self, keys: Vec<String>) {
        for key in keys {
            self.eligible.remove(&key);
        }
    }

    pub(super) fn prepare(
        &mut self,
        records: &Records,
        unsaved: &mut Unsaved,
        now: Duration,
        theme: Option<Theme>,
    ) -> Option<Batch> {
        self.eligible.retain(|_, until| *until > now);
        let day = utc_day(now)?;
        // An unattempted preview is not an actual report for another day.
        // A reserved retry keeps its original contribution and body; after the
        // receiver's accepted late window it is settled rather than re-keyed.
        if let Some(saved) = &self.pending {
            if let Some(contribution) = &saved.contribution {
                let age = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d")
                    .ok()?
                    .signed_duration_since(
                        chrono::NaiveDate::parse_from_str(&contribution.day, "%Y-%m-%d").ok()?,
                    );
                if saved.attempted && age.num_days() < 0 {
                    return None;
                }
                if (!saved.attempted && contribution.day != day) || age.num_days() > 7 {
                    if saved.attempted {
                        self.settle(saved.keys.clone());
                    }
                    self.pending = None;
                }
            }
        }
        let extra = unsaved.records();
        if let Some(saved) = &self.pending {
            let (own, expected) = unsaved
                .part_of(saved.id)
                .unwrap_or((&[], saved.digest.as_str()));
            let candidates = saved
                .keys
                .iter()
                .filter(|key| self.eligible.contains_key(*key))
                .filter_map(|key| records.get_key_value(key))
                .chain(own.iter().filter_map(|key| extra.get_key_value(key)));
            if let Some(batch) = Batch::build_for(
                saved.id,
                candidates,
                saved.contribution.as_ref(),
                saved.details.as_ref(),
            ) {
                if batch.keys.iter().eq(saved.keys.iter().chain(own))
                    && digest(&batch.body) == expected
                {
                    return Some(batch);
                }
            }
            // If an attempted request changed or expired, its remaining rows
            // cannot safely be re-keyed. The receiver might have accepted them.
            if saved.attempted {
                self.settle(saved.keys.clone());
            }
            self.pending = None;
        }
        unsaved.release();
        let extra = unsaved.records();
        let candidates = records
            .iter()
            .filter(|(key, _)| self.eligible.contains_key(*key))
            .chain(&extra);
        let placeholder = self
            .installation_consent
            .then(|| Contribution::placeholder(day.clone()));
        let details = (self.agreed_terms >= 1).then_some(Details { theme });
        let mut batch = Batch::build_for(
            Uuid::new_v4(),
            candidates,
            placeholder.as_ref(),
            details.as_ref(),
        )?;
        let contribution = if self.installation_consent {
            let value = self.periods.propose(day, &batch.observed_errors)?;
            batch.set_contribution(&value)?;
            Some(value)
        } else {
            None
        };
        let mixed = unsaved.hold(&batch);
        self.pending = Some(Pending {
            id: batch.id,
            keys: batch
                .keys
                .iter()
                .filter(|key| !extra.contains_key(*key))
                .cloned()
                .collect(),
            digest: if mixed {
                String::new()
            } else {
                digest(&batch.body)
            },
            attempted: false,
            installation: None,
            contribution,
            details,
        });
        Some(batch)
    }

    pub(super) fn reserve(
        &mut self,
        records: &Records,
        unsaved: &mut Unsaved,
        now: Duration,
        theme: Option<Theme>,
    ) -> Option<Batch> {
        if !self.due(now) {
            return None;
        }
        let batch = self.prepare(records, unsaved, now, theme)?;
        self.last_attempt = Some(now);
        let pending = self.pending.as_mut()?;
        if let Some(contribution) = &pending.contribution {
            self.periods.reserve(contribution);
        }
        pending.attempted = true;
        unsaved.attempt();
        Some(batch)
    }

    /// Whether a session started under the consent that still stands.
    pub(super) fn counts(&self, started: SystemTime) -> bool {
        self.choice == Some(true) && self.enabled_since.is_some_and(|since| started >= since)
    }

    pub(in crate::runtime_diagnostics::usage) fn finish(&mut self, id: Uuid) {
        if let Some(saved) = self.pending.take_if(|p| p.id == id && p.attempted) {
            self.settle(saved.keys);
        }
    }
}
