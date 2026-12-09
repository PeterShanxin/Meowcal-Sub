//! A protected per-user store for one draft and one frozen feedback attempt.
use super::require_main;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, WebviewWindow};
use uuid::Uuid;

const MAX_PLAIN_BYTES: usize = 38 << 20;
// Drafts can include both eight original images and their public copies.
const MAX_DRAFT_BYTES: usize = 165 << 20;
const SEALED_OVERHEAD: usize = 1 << 20;
const STORAGE: &str = "FEEDBACK_LOCAL_STORAGE";
const DRAFT: &str = "feedback-draft-v1.bin";

fn plain_limit(name: &str) -> usize {
    if name == DRAFT {
        MAX_DRAFT_BYTES
    } else {
        MAX_PLAIN_BYTES
    }
}

pub(crate) fn read(dir: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    let file = match File::open(dir.join(name)) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(STORAGE.into()),
    };
    let limit = plain_limit(name);
    let sealed_limit = limit + SEALED_OVERHEAD;
    let mut sealed = Vec::new();
    file.take((sealed_limit + 1) as u64)
        .read_to_end(&mut sealed)
        .map_err(|_| STORAGE)?;
    if sealed.is_empty() || sealed.len() > sealed_limit {
        return Err(STORAGE.into());
    }
    let plain = protect(&sealed, false)?;
    if plain.len() > limit {
        return Err(STORAGE.into());
    }
    Ok(Some(plain))
}

pub(crate) fn write(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() > plain_limit(name) {
        return Err(STORAGE.into());
    }
    let sealed = protect(bytes, true)?;
    let stage = dir.join(format!("feedback-{}.tmp", Uuid::new_v4()));
    let mut file = File::create_new(&stage).map_err(|_| STORAGE)?;
    let result = file.write_all(&sealed).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&stage, dir.join(name)));
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result.map_err(|_| STORAGE.into())
}

pub(crate) fn clear(dir: &Path, name: &str) -> Result<(), String> {
    match fs::remove_file(dir.join(name)) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(STORAGE.into()),
    }
}

pub(crate) fn clear_confirmed_draft(dir: &Path, request_id: Uuid) -> Result<(), String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct DraftIdentity {
        request_id: Uuid,
    }
    let Some(bytes) = read(dir, DRAFT)? else {
        return Ok(());
    };
    let (prefix, rest) = bytes.split_at_checked(4).ok_or(STORAGE)?;
    let len = u32::from_be_bytes(prefix.try_into().map_err(|_| STORAGE)?) as usize;
    if len > 128 * 1024 {
        return Err(STORAGE.into());
    }
    let (metadata, _) = rest.split_at_checked(len).ok_or(STORAGE)?;
    let current: DraftIdentity = serde_json::from_slice(metadata).map_err(|_| STORAGE)?;
    if current.request_id == request_id {
        clear(dir, DRAFT)?;
    }
    Ok(())
}

pub(crate) async fn transaction<T: Send + 'static>(
    window: &WebviewWindow,
    action: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    require_main(window)?;
    let dir = window.path().app_data_dir().map_err(|_| STORAGE)?;
    tokio::task::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|_| STORAGE)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("feedback-local.lock"))
            .map_err(|_| STORAGE)?;
        lock.lock().map_err(|_| STORAGE)?;
        action(&dir)
    })
    .await
    .map_err(|_| STORAGE)?
}

// Windows DPAPI uses the current Windows user; never use machine-wide scope.
#[cfg(windows)]
fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(bytes.len()).map_err(|_| STORAGE)?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // The OS owns the returned allocation. The input remains borrowed until
    // the API returns, and the guard frees the output on every exit.
    unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        }
    }
    .map_err(|_| STORAGE)?;
    if out.pbData.is_null() {
        return Err(STORAGE.into());
    }
    let allocation = scopeguard::guard(out.pbData, |ptr| unsafe {
        let _ = LocalFree(Some(HLOCAL(ptr.cast())));
    });
    if out.cbData as usize > MAX_DRAFT_BYTES + SEALED_OVERHEAD {
        return Err(STORAGE.into());
    }
    // DPAPI allocated exactly cbData bytes and the guard still holds it.
    let result = unsafe { std::slice::from_raw_parts(*allocation, out.cbData as usize).to_vec() };
    Ok(result)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err(STORAGE.into())
}

#[tauri::command]
pub async fn feedback_draft_load(window: WebviewWindow) -> Result<Response, String> {
    transaction(&window, |dir| Ok(read(dir, DRAFT)?.unwrap_or_default()))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn feedback_draft_save(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(STORAGE.into());
    };
    if bytes.len() > MAX_DRAFT_BYTES {
        return Err(STORAGE.into());
    }
    let bytes = bytes.clone();
    transaction(&window, move |dir| {
        if bytes.is_empty() {
            clear(dir, DRAFT)
        } else {
            write(dir, DRAFT, &bytes)
        }
    })
    .await
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn confirmed_attempt_clears_only_its_own_draft() {
        let dir = std::env::temp_dir().join(format!("meowcal-draft-test-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let _cleanup = scopeguard::guard(&dir, |path| {
            let _ = fs::remove_dir_all(path);
        });
        let original = Uuid::new_v4();
        let edited = Uuid::new_v4();
        let json = serde_json::to_vec(&serde_json::json!({"requestId": edited})).unwrap();
        let mut draft = (json.len() as u32).to_be_bytes().to_vec();
        draft.extend(json);
        write(&dir, DRAFT, &draft).unwrap();
        clear_confirmed_draft(&dir, original).unwrap();
        assert_eq!(
            read(&dir, DRAFT).unwrap().as_deref(),
            Some(draft.as_slice())
        );
        clear_confirmed_draft(&dir, edited).unwrap();
        assert!(read(&dir, DRAFT).unwrap().is_none());
    }

    #[test]
    fn protected_draft_round_trips_and_corrupt_data_does_not_open() {
        let plain = b"fictional draft text and attachment fixture";
        let mut sealed = protect(plain, true).unwrap();
        assert!(!sealed.windows(plain.len()).any(|part| part == plain));
        assert_eq!(protect(&sealed, false).unwrap(), plain);
        let middle = sealed.len() / 2;
        sealed[middle] ^= 1;
        assert!(protect(&sealed, false).is_err());
    }
}
