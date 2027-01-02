use super::reread::{compare, Reread, SETTLES_AFTER};
use super::*;

impl<R> SubtitleQueue<R> {
    /// A hint for scheduling the next capture. Only another observation
    /// can end an active cue, even if recognition itself took this long.
    pub(crate) fn quiet_remaining(&self, captured: Instant) -> Option<Duration> {
        self.active.as_ref()?;
        let elapsed = captured.saturating_duration_since(self.quiet_since?);
        self.quiet_for.checked_sub(elapsed)
    }

    /// Ineligible observations can keep a paused cue alive, but cannot create
    /// work. Two consecutive readings confirm new text. A line is only ever
    /// taken for the one on screen by `reread`'s rules.
    pub fn observe(&mut self, frame: Frame, eligible: bool, now: Instant) -> Option<u64> {
        self.read(frame, CueInput::Area { eligible }, now)
    }

    pub fn read(&mut self, frame: Frame, source: CueInput, now: Instant) -> Option<u64> {
        let observed_at = frame.started;
        let key = identity(&frame.text);
        let scan = matches!(source, CueInput::Scan);
        if scan && (self.next_id != 0 || self.candidate.is_some()) {
            return None;
        }
        if key.is_empty() {
            self.candidate = None;
            let since = *self.quiet_since.get_or_insert(frame.started);
            if observed_at.saturating_duration_since(since) >= self.quiet_for {
                self.end_active(since);
            }
            return None;
        }
        self.quiet_since = None;
        let mut settling = false;
        if let Some(active) = &mut self.active {
            // Keep the scan text for translation and retries. Match later reads by the area's key.
            if std::mem::take(&mut active.awaiting_area)
                && digit_in_word(active.key.as_bytes(), key.as_bytes())
            {
                active.key.clone_from(&key);
            }
            let reread = if active.key == key {
                Reread::Same
            } else {
                compare(&active.text, &frame.text)
            };
            if reread == Reread::Garbled {
                let since = *active.garbled_since.get_or_insert(observed_at);
                settling = observed_at.saturating_duration_since(since) < SETTLES_AFTER;
            }
            if reread == Reread::Same {
                active.garbled_since = None;
                active.last_seen = frame.started;
                self.candidate = None;
                if active.retry_at.is_some_and(|at| now >= at)
                    && !self
                        .entries
                        .iter()
                        .any(|entry| entry.job.cue_id == active.id)
                {
                    let id = active.id;
                    active.retry_at = None;
                    let mut frame = frame;
                    frame.text.clone_from(&active.text);
                    self.enqueue(id, frame, now, None);
                    return Some(id);
                }
                return None;
            }
        }
        let confirmed = self.candidate.as_ref().is_some_and(|(pending, first)| {
            pending == &key
                && frame.started > first.started
                && frame.started.saturating_duration_since(first.started) <= Duration::from_secs(2)
        });
        if confirmed && settling {
            return None;
        }
        let first = match source {
            CueInput::Scan => Some(frame.clone()),
            CueInput::Area { eligible: true } if confirmed => self.candidate.take().map(|(_, f)| f),
            _ => None,
        };
        if let Some(mut first) = first {
            first.text = frame.text;
            let completes = self
                .active
                .as_ref()
                .filter(|active| {
                    extends(&key, &active.key)
                        && first.started.saturating_duration_since(active.started) <= GROWS_WITHIN
                })
                .map(|active| active.id);
            if let Some(partial) = completes {
                self.lines.forget(partial);
            }
            self.end_active(first.started);
            if let Some(partial) = completes {
                self.supersede(partial);
            }
            self.next_id += 1;
            let id = self.next_id;
            self.active = Some(Active {
                id,
                awaiting_area: scan,
                key,
                text: first.text.clone(),
                started: first.started,
                last_seen: frame.started,
                retry_at: None,
                garbled_since: None,
            });
            self.enqueue(id, first, now, completes);
            return Some(id);
        }
        if !confirmed {
            self.candidate = Some((key, frame));
        }
        if let Some(active) = &self.active {
            if confirmed
                && observed_at.saturating_duration_since(active.last_seen) >= self.quiet_for
            {
                let changed_at = self
                    .candidate
                    .as_ref()
                    .map_or(observed_at, |(_, first)| first.started);
                self.end_active(changed_at);
            }
        }
        None
    }

    /// A partial cue that has not started translating is dropped; one already
    /// translating finishes but is never shown.
    fn supersede(&mut self, partial: u64) {
        self.entries.retain(|entry| {
            entry.job.cue_id != partial || entry.in_flight || entry.ready.is_some()
        });
        for entry in &mut self.entries {
            if entry.job.cue_id == partial {
                entry.superseded = true;
            }
        }
    }

    fn enqueue(&mut self, id: u64, frame: Frame, now: Instant, completes: Option<u64>) {
        self.lines.open(id);
        self.entries.push_back(Entry {
            job: Job {
                cue_id: id,
                generation: self.generation,
                frame,
                queue_ms: 0,
            },
            queued_at: now,
            end: None,
            in_flight: false,
            ready: None,
            completes,
            superseded: false,
        });
        self.stats.enqueued += 1;
        self.recover_if_stalled(now);
    }

    fn end_active(&mut self, end: Instant) {
        if let Some(active) = self.active.take() {
            for entry in &mut self.entries {
                if entry.job.cue_id == active.id {
                    entry.end = Some(end);
                }
            }
            if let Some(visible) = &mut self.visible {
                if visible.id == active.id {
                    visible.end = Some(end);
                }
            }
            self.settle_lines();
        }
    }
}

fn digit_in_word(a: &[u8], b: &[u8]) -> bool {
    let Some(i) = a.iter().zip(b).position(|(x, y)| x != y) else {
        return false;
    };
    i > 0
        && a[i - 1].is_ascii_alphabetic()
        && a.get(i + 1).is_some_and(u8::is_ascii_alphabetic)
        && a[i + 1..] == b[i + 1..]
        && ((a[i].is_ascii_alphabetic() && b[i].is_ascii_digit())
            || (b[i].is_ascii_alphabetic() && a[i].is_ascii_digit()))
}

/// Whether `line` is `partial` with more text around it. A Latin word that
/// only grew (`can` to `can't`) is a different line, not a completed one.
pub(super) fn extends(line: &str, partial: &str) -> bool {
    if partial.is_empty() || line.len() == partial.len() {
        return false;
    }
    line.match_indices(partial).any(|(at, _)| {
        let before = line[..at].chars().next_back();
        let after = line[at + partial.len()..].chars().next();
        let joins = |outer: Option<char>, inner: Option<char>| {
            outer
                .zip(inner)
                .is_some_and(|(o, i)| in_word(o) && in_word(i))
        };
        !joins(before, partial.chars().next()) && !joins(after, partial.chars().next_back())
    })
}

/// Han and kana run words together, so any of their characters may end a part.
fn in_word(c: char) -> bool {
    let unspaced = matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{3134f}');
    (c.is_alphanumeric() || c == '\'') && !unspaced
}

/// Keep word boundaries, digits, apostrophes and decimal punctuation. OCR's
/// whitespace/case and trailing sentence punctuation do not create new cues.
pub(super) fn identity(text: &str) -> String {
    let mut tokens = text.split_whitespace().peekable();
    let mut words: Vec<&str> = Vec::new();
    while let Some(word) = tokens.next() {
        // OCR can lose a standalone speaker dash between consecutive frames.
        // Ignore it only at a sentence boundary before a word, for identity
        // alone; the text sent to translation is unchanged.
        if word == "-"
            && words
                .last()
                .is_none_or(|prev| prev.ends_with(['.', '!', '?']))
            && tokens
                .peek()
                .and_then(|next| next.chars().next())
                .is_some_and(char::is_alphabetic)
        {
            continue;
        }
        words.push(word);
    }
    let mut key = words
        .join(" ")
        .trim_end_matches(['.', ',', '!', '?', ';', ':', '。', '，', '！', '？', '…'])
        .replace(['’', '‘'], "'")
        // PP-OCR alternates these equivalent forms on an unchanged Chinese
        // glyph. Keep other CJK character changes significant.
        .replace(['凈', '淨'], "净")
        .to_lowercase();
    // PP-OCR can alternate between "Ican't" and "I can't". Keep the
    // original text for translation and all other word boundaries intact.
    if let Some(pronoun) = key
        .split(' ')
        .next()
        .and_then(|word| word.strip_suffix("can't"))
        .filter(|word| matches!(*word, "i" | "you" | "he" | "she" | "it" | "we" | "they"))
    {
        key.insert(pronoun.len(), ' ');
    }
    key
}
