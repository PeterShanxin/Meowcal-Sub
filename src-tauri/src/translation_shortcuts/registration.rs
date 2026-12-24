use super::{registration_error, Chord, IDS, LPARAM};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct Bindings {
    keys: [Option<(i32, Chord)>; 2],
    failures: [Option<(Chord, &'static str)>; 2],
}

impl Bindings {
    pub(super) fn error(&self, index: usize) -> Option<&'static str> {
        self.failures[index].map(|(_, error)| error)
    }

    pub(super) fn active(&self, index: usize) -> bool {
        self.keys[index].is_some()
    }

    pub(super) fn index(&self, id: i32) -> Option<usize> {
        self.keys
            .iter()
            .position(|slot| slot.is_some_and(|key| key.0 == id))
    }

    pub(super) fn matches(&self, index: usize, message: LPARAM) -> bool {
        self.keys[index].is_some_and(|(_, chord)| chord.matches_message(message))
    }

    // Keep the live keys until the disk write succeeds. Two spare IDs let us
    // reserve both replacements without opening a race with another app.
    pub(super) fn reserve(
        &self,
        requested: Option<[Chord; 2]>,
        mut register: impl FnMut(i32, Chord) -> Result<(), windows::core::HRESULT>,
    ) -> Self {
        let mut next = Self::default();
        let Some(pair) = requested else { return next };
        let mut free = IDS.into_iter().filter(|id| self.index(*id).is_none());
        for (index, chord) in pair.into_iter().enumerate() {
            if let Some(key) = self.keys.iter().flatten().find(|key| key.1 == chord) {
                next.keys[index] = Some(*key);
                continue;
            }
            let Some(id) = free.next() else {
                next.failures[index] = Some((chord, "SHORTCUT_UNAVAILABLE"));
                continue;
            };
            match register(id, chord) {
                Ok(()) => next.keys[index] = Some((id, chord)),
                Err(code) => {
                    next.failures[index] = Some((chord, registration_error(IDS[index], code)))
                }
            }
        }
        next
    }

    pub(super) fn check(
        &self,
        next: Self,
        enabling: bool,
        release: impl FnMut(i32),
    ) -> Result<Self, &'static str> {
        if enabling && next.keys.iter().any(Option::is_some) {
            return Ok(next);
        }
        for (previous, failure) in self.failures.into_iter().zip(next.failures) {
            let Some((chord, error)) = failure else {
                continue;
            };
            // A conflict belongs to a particular combination on a particular action.
            if previous.is_some_and(|(old, _)| old == chord) {
                continue;
            }
            next.release_except(self, release);
            return Err(error);
        }
        Ok(next)
    }

    fn release_except(&self, keep: &Self, mut release: impl FnMut(i32)) {
        for (id, _) in self.keys.iter().flatten() {
            if keep.index(*id).is_none() {
                release(*id);
            }
        }
    }

    pub(super) fn finish(&mut self, mut next: Self, saved: bool, release: impl FnMut(i32)) {
        if saved {
            std::mem::swap(self, &mut next);
        }
        next.release_except(self, release);
    }
}
