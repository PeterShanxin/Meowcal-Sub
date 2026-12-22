//! Sessions completed while logging was Off. They stay in this process and
//! are lost when it exits. The ledger file never names them.
use super::super::Record;
use super::queue::{digest, Records};
use super::summary::Batch;
use std::collections::BTreeMap;
use std::time::{Duration, SystemTime};
use uuid::Uuid;

/// The rows of one summary that came from this process's memory.
struct Pending {
    id: Uuid,
    keys: Vec<String>,
    digest: String,
    attempted: bool,
}

#[derive(Default)]
pub(crate) struct Unsaved {
    /// The start of the consent period that the sessions belong to.
    since: Option<SystemTime>,
    sessions: BTreeMap<String, (Duration, Record)>,
    pending: Option<Pending>,
}

impl Unsaved {
    /// Drop everything that another consent period counted, or that expired.
    pub fn keep_current(&mut self, since: Option<SystemTime>, now: Duration) {
        if self.since != since || since.is_none() {
            *self = Self {
                since,
                ..Self::default()
            };
        }
        self.sessions.retain(|_, (until, _)| *until > now);
    }

    pub fn is_empty(&self) -> bool {
        self.sessions.is_empty()
    }

    pub fn add(&mut self, record: Record, until: Duration) {
        // Saved sessions use hexadecimal keys, so the two never collide.
        let key = format!("unsaved-{}", Uuid::new_v4());
        self.sessions.insert(key, (until, record));
    }

    /// The saved records to choose from, together with these sessions.
    pub fn records(&self) -> Records {
        self.sessions
            .iter()
            .map(|(key, (_, record))| (key.clone(), record.clone()))
            .collect()
    }

    /// The keys and body digest of the summary `id`, if it has rows from here.
    pub fn part_of(&self, id: Uuid) -> Option<(&[String], &str)> {
        self.pending
            .as_ref()
            .filter(|pending| pending.id == id)
            .map(|pending| (pending.keys.as_slice(), pending.digest.as_str()))
    }

    /// The last summary was replaced. The receiver may have accepted an
    /// attempted one, so its rows cannot be counted again.
    pub fn release(&mut self) {
        if let Some(pending) = self.pending.take().filter(|pending| pending.attempted) {
            self.settle(&pending.keys);
        }
    }

    /// Remember which of the summary's rows came from here. Returns whether
    /// any did.
    pub fn hold(&mut self, batch: &Batch) -> bool {
        let keys: Vec<String> = batch
            .keys
            .iter()
            .filter(|key| self.sessions.contains_key(*key))
            .cloned()
            .collect();
        self.pending = (!keys.is_empty()).then(|| Pending {
            id: batch.id,
            keys,
            digest: digest(&batch.body),
            attempted: false,
        });
        self.pending.is_some()
    }

    pub fn attempt(&mut self) {
        if let Some(pending) = &mut self.pending {
            pending.attempted = true;
        }
    }

    pub fn finish(&mut self, id: Uuid) {
        if let Some(pending) = self.pending.take_if(|pending| pending.id == id) {
            self.settle(&pending.keys);
        }
    }

    fn settle(&mut self, keys: &[String]) {
        for key in keys {
            self.sessions.remove(key);
        }
    }
}
