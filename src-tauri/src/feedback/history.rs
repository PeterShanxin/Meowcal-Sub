use super::{require_main, valid_category, valid_issue_number, valid_title};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use tauri::{Manager, WebviewWindow};
use uuid::Uuid;

const FILE_NAME: &str = "feedback-history.json";
const MAX_RECORDS: usize = 100;
const MAX_BYTES: u64 = 128 * 1024;

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    issue_number: u64,
    title: String,
    #[serde(rename = "type")]
    category: String,
    posted_at: i64,
}

#[derive(Debug, thiserror::Error)]
enum HistoryError {
    #[error("{0}")]
    Io(#[from] io::Error),
    #[error("invalid JSON at line {0}, column {1}")]
    Json(usize, usize),
    #[error("invalid history records")]
    Invalid,
}

fn load(path: &Path) -> Result<Vec<Record>, HistoryError> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err.into()),
    };
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(HistoryError::Invalid);
    }
    let mut records: Vec<Record> = serde_json::from_slice(&bytes)
        .map_err(|error| HistoryError::Json(error.line(), error.column()))?;
    let mut issues = HashSet::new();
    if records.len() > MAX_RECORDS
        || records
            .iter()
            .any(|row| !valid(row) || !issues.insert(row.issue_number))
    {
        return Err(HistoryError::Invalid);
    }
    sort(&mut records);
    Ok(records)
}

fn valid(row: &Record) -> bool {
    valid_issue_number(row.issue_number)
        && valid_title(&row.title)
        && valid_category(&row.category)
        && (1..=8_640_000_000_000_000).contains(&row.posted_at)
}

fn sort(records: &mut [Record]) {
    records.sort_unstable_by_key(|row| Reverse((row.posted_at, row.issue_number)));
}

fn write_atomic(dir: &Path, records: &[Record]) -> Result<(), HistoryError> {
    let bytes = serde_json::to_vec(records).map_err(|_| HistoryError::Invalid)?;
    let stage = dir.join(format!("feedback-history.{}.tmp", Uuid::new_v4()));
    let mut file = File::create_new(&stage)?;
    let result = file.write_all(&bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&stage, dir.join(FILE_NAME)));
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result.map_err(Into::into)
}

fn update(
    dir: &Path,
    change: impl FnOnce(&mut Vec<Record>) -> bool,
) -> Result<Vec<Record>, HistoryError> {
    fs::create_dir_all(dir)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("feedback-history.lock"))?;
    lock.lock()?;
    let mut records = load(&dir.join(FILE_NAME))?;
    if change(&mut records) {
        write_atomic(dir, &records)?;
    }
    Ok(records)
}

fn add(dir: &Path, row: Record) -> Result<Vec<Record>, HistoryError> {
    if !valid(&row) {
        return Err(HistoryError::Invalid);
    }
    update(dir, |records| {
        if records
            .iter()
            .any(|old| old.issue_number == row.issue_number)
        {
            return false;
        }
        records.push(row);
        sort(records);
        records.truncate(MAX_RECORDS);
        true
    })
}

fn remove(dir: &Path, issue_number: u64) -> Result<Vec<Record>, HistoryError> {
    update(dir, |records| {
        let count = records.len();
        records.retain(|row| row.issue_number != issue_number);
        records.len() != count
    })
}

async fn run(
    window: &WebviewWindow,
    operation: &'static str,
    action: impl FnOnce(&Path) -> Result<Vec<Record>, HistoryError> + Send + 'static,
) -> Result<Vec<Record>, String> {
    require_main(window)?;
    let error = |error: &dyn std::fmt::Display| {
        tracing::error!(operation, %error, "Feedback history unavailable");
        "FEEDBACK_HISTORY_UNAVAILABLE".to_owned()
    };
    let dir = window.path().app_data_dir().map_err(|err| error(&err))?;
    tokio::task::spawn_blocking(move || action(&dir))
        .await
        .map_err(|err| error(&err))?
        .map_err(|err| error(&err))
}

pub(crate) async fn record(
    window: &WebviewWindow,
    issue_number: u64,
    title: String,
    category: String,
) -> Result<(), String> {
    let row = Record {
        issue_number,
        title: title.trim().into(),
        category,
        posted_at: chrono::Utc::now().timestamp_millis(),
    };
    run(window, "add", move |dir| add(dir, row))
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn feedback_history_list(window: WebviewWindow) -> Result<Vec<Record>, String> {
    run(&window, "list", |dir| load(&dir.join(FILE_NAME))).await
}

#[tauri::command]
pub async fn feedback_history_remove(
    window: WebviewWindow,
    issue_number: u64,
) -> Result<Vec<Record>, String> {
    run(&window, "remove", move |dir| remove(dir, issue_number)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("meowcal-feedback-{}", Uuid::new_v4())))
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn row(number: u64) -> Record {
        Record {
            issue_number: number,
            title: "天文台 subtitles".into(),
            category: "subtitles".into(),
            posted_at: number as i64,
        }
    }

    #[test]
    fn round_trip_keeps_only_receipt_fields_and_removes_by_number() {
        let dir = TestDir::new();
        add(&dir.0, row(1)).unwrap();
        add(&dir.0, row(2)).unwrap();
        let file = dir.0.join(FILE_NAME);
        assert_eq!(load(&file).unwrap(), [row(2), row(1)]);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&fs::read(&file).unwrap()).unwrap()[0],
            serde_json::json!({"issueNumber": 2, "title": "天文台 subtitles", "type": "subtitles", "postedAt": 2})
        );
        assert_eq!(remove(&dir.0, 2).unwrap(), [row(1)]);
        assert_eq!(load(&file).unwrap(), [row(1)]);
    }

    #[test]
    fn repeated_receipt_keeps_original_post_time() {
        let dir = TestDir::new();
        add(&dir.0, row(1)).unwrap();
        let mut repeated = row(1);
        repeated.posted_at = 123;
        assert_eq!(add(&dir.0, repeated).unwrap(), [row(1)]);
    }

    #[test]
    fn retains_the_100_newest_post_times() {
        let dir = TestDir::new();
        for number in (1..=102).rev() {
            add(&dir.0, row(number)).unwrap();
        }
        let actual = load(&dir.0.join(FILE_NAME)).unwrap();
        assert_eq!(actual, (3..=102).rev().map(row).collect::<Vec<_>>());
    }

    #[test]
    fn invalid_receipt_is_refused_without_touching_the_file() {
        let dir = TestDir::new();
        add(&dir.0, row(1)).unwrap();
        let file = dir.0.join(FILE_NAME);
        let saved = fs::read(&file).unwrap();
        let mut swapped = row(2);
        swapped.category = swapped.title.clone();
        assert!(matches!(add(&dir.0, swapped), Err(HistoryError::Invalid)));
        assert_eq!(fs::read(&file).unwrap(), saved);
    }

    #[test]
    fn missing_file_is_empty() {
        let dir = TestDir::new();
        assert!(load(&dir.0.join(FILE_NAME)).unwrap().is_empty());
        assert!(!dir.0.exists());
    }

    #[test]
    fn corrupt_file_is_preserved_by_both_mutations() {
        let dir = TestDir::new();
        fs::create_dir(&dir.0).unwrap();
        let file = dir.0.join(FILE_NAME);
        for corrupt in [
            b"[{".as_slice(),
            br#"[{"issueNumber":1,"title":"X","type":"other","postedAt":1,"body":"private"}]"#,
        ] {
            fs::write(&file, corrupt).unwrap();
            assert!(matches!(load(&file), Err(HistoryError::Json(..))));
            assert!(matches!(add(&dir.0, row(1)), Err(HistoryError::Json(..))));
            assert!(matches!(remove(&dir.0, 1), Err(HistoryError::Json(..))));
            assert_eq!(fs::read(&file).unwrap(), corrupt);
        }
    }

    #[test]
    fn parallel_writers_keep_both_receipts() {
        let dir = TestDir::new();
        std::thread::scope(|scope| {
            scope.spawn(|| add(&dir.0, row(1)).unwrap());
            scope.spawn(|| add(&dir.0, row(2)).unwrap());
        });
        assert_eq!(load(&dir.0.join(FILE_NAME)).unwrap(), [row(2), row(1)]);
    }
}
