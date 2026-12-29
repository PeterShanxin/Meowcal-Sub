//! Work for one thread, where new work replaces what is still waiting.

use std::collections::VecDeque;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

struct State<T> {
    items: VecDeque<T>,
    closed: bool,
}

pub struct Queue<T> {
    state: Mutex<State<T>>,
    changed: Condvar,
}

impl<T> Queue<T> {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(State {
                items: VecDeque::new(),
                closed: false,
            }),
            changed: Condvar::new(),
        }
    }

    pub fn replace(&self, items: impl IntoIterator<Item = T>) {
        self.lock().items = items.into_iter().collect();
        self.changed.notify_one();
    }

    pub fn close(&self) {
        self.lock().closed = true;
        self.changed.notify_one();
    }

    /// Waits for the next item. `None` once the queue is closed, whatever is still in it.
    pub fn next(&self) -> Option<T> {
        let mut state = self
            .changed
            .wait_while(self.lock(), |state| !state.closed && state.items.is_empty())
            .unwrap_or_else(PoisonError::into_inner);
        if state.closed {
            return None;
        }
        state.items.pop_front()
    }

    fn lock(&self) -> MutexGuard<'_, State<T>> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_work_replaces_waiting_work() {
        let queue = Queue::new();
        queue.replace(["old", "older"]);
        queue.replace(["new"]);
        assert_eq!(queue.next(), Some("new"));
    }

    #[test]
    fn nothing_is_left_to_do_once_it_is_closed() {
        let queue = Queue::new();
        queue.replace(["waiting"]);
        queue.close();
        assert_eq!(queue.next(), None);
    }
}
