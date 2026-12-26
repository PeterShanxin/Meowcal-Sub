//! How long each step took, for measurements. It never holds subtitle text.

use serde_json::Value;
use std::fs::File;
use std::io::{Result, Write};
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

pub struct Timings {
    file: Option<Mutex<File>>,
}

impl Timings {
    pub fn open(path: Option<&Path>) -> Result<Self> {
        let file = path.map(File::create).transpose()?.map(Mutex::new);
        Ok(Self { file })
    }

    /// Milliseconds since 1970, the clock that `Date.now()` in the browser uses.
    pub fn now(&self) -> f64 {
        let since = SystemTime::now().duration_since(UNIX_EPOCH);
        since.map_or(0.0, |since| since.as_secs_f64() * 1000.0)
    }

    pub fn write(&self, entry: &Value) {
        if let Some(file) = &self.file {
            let mut file = file.lock().unwrap_or_else(PoisonError::into_inner);
            let _ = writeln!(file, "{entry}");
        }
    }
}
