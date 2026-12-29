//! A thread that owns one Core process. It can be stopped while Core is still busy.

use crate::browser::Browser;
use crate::core_process::{CoreError, Lifeline};
use crate::messages::Reply;
use crate::queue::Queue;
use std::sync::Arc;
use std::thread::JoinHandle;

pub struct Worker<T> {
    queue: Arc<Queue<T>>,
    lifeline: Arc<Lifeline>,
    thread: Option<JoinHandle<()>>,
}

impl<T: Send + 'static> Worker<T> {
    pub fn start<F>(browser: Arc<Browser>, run: F) -> Self
    where
        F: FnOnce(&Queue<T>, &Arc<Lifeline>) -> Result<(), CoreError> + Send + 'static,
    {
        let queue = Arc::new(Queue::new());
        let lifeline = Arc::new(Lifeline::default());
        let (work, life) = (queue.clone(), lifeline.clone());
        let thread = std::thread::spawn(move || {
            if let Err(error) = run(&work, &life) {
                // Stopping it from outside ends the current request with an error too.
                if !life.is_cut() {
                    let _ = browser.send(&Reply::Error(error.code));
                }
            }
        });
        Self {
            queue,
            lifeline,
            thread: Some(thread),
        }
    }

    pub fn want(&self, items: impl IntoIterator<Item = T>) {
        self.queue.replace(items);
    }

    /// Tells the thread and Core to end, without waiting for them.
    pub fn stop(&self) {
        self.queue.close();
        self.lifeline.cut();
    }
}

impl<T> Drop for Worker<T> {
    fn drop(&mut self) {
        self.queue.close();
        self.lifeline.cut();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
