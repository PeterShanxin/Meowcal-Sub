//! The user's cloud key, kept in Windows Credential Manager under one entry
//! per provider, or per address for a custom one (see `key_slot`). It is never written to the settings file or the logs.

use std::sync::atomic::{AtomicU64, Ordering};

/// Credential Manager target for a provider's key.
fn target(provider: &str) -> String {
    format!("Meowcal Sub/name-detection/{provider}")
}

/// A key worth storing: printable ASCII with no spaces, as provider keys are.
pub fn valid_key(key: &str) -> bool {
    let len = key.len();
    (8..=512).contains(&len) && key.bytes().all(|b| b.is_ascii_graphic())
}

#[cfg(windows)]
mod store {
    use windows::core::{HRESULT, HSTRING, PWSTR};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    };

    fn not_found(error: &windows::core::Error) -> bool {
        error.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0)
    }

    pub fn save(target: &str, key: &str) -> Result<(), String> {
        let mut name: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
        let mut blob = key.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(name.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: `name` and `blob` outlive the call, which copies both.
        let result = unsafe { CredWriteW(&credential, 0) };
        blob.fill(0);
        result.map_err(|e| format!("credential write failed: {}", e.code()))
    }

    pub fn load(target: &str) -> Result<Option<String>, String> {
        let name = HSTRING::from(target);
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `found` receives a buffer owned by the system, freed below.
        if let Err(e) = unsafe { CredReadW(&name, CRED_TYPE_GENERIC, None, &mut found) } {
            return if not_found(&e) {
                Ok(None)
            } else {
                Err(format!("credential read failed: {}", e.code()))
            };
        }
        if found.is_null() {
            return Ok(None);
        }
        // SAFETY: CredReadW succeeded, so `found` points at one credential
        // whose blob holds `CredentialBlobSize` bytes.
        let key = unsafe {
            let credential = &*found;
            let bytes = if credential.CredentialBlob.is_null() {
                &[][..]
            } else {
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
            };
            let key = String::from_utf8(bytes.to_vec()).ok();
            CredFree(found as *const _);
            key
        };
        Ok(key.filter(|k| super::valid_key(k)))
    }

    pub fn delete(target: &str) -> Result<(), String> {
        let name = HSTRING::from(target);
        // SAFETY: plain call with a valid, NUL-terminated target name.
        match unsafe { CredDeleteW(&name, CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(()),
            Err(e) if not_found(&e) => Ok(()),
            Err(e) => Err(format!("credential delete failed: {}", e.code())),
        }
    }
}

#[cfg(not(windows))]
mod store {
    const UNSUPPORTED: &str = "the key store is available on Windows only";

    pub fn save(_target: &str, _key: &str) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    pub fn load(_target: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    pub fn delete(_target: &str) -> Result<(), String> {
        Ok(())
    }
}

pub fn save_key(provider: &str, key: &str) -> Result<(), String> {
    let key = key.trim();
    if !valid_key(key) {
        return Err("invalid key".into());
    }
    store::save(&target(provider), key)
}

pub fn load_key(provider: &str) -> Result<Option<String>, String> {
    store::load(&target(provider))
}

pub fn delete_key(provider: &str) -> Result<(), String> {
    store::delete(&target(provider))?;
    DELETIONS.fetch_add(1, Ordering::Relaxed);
    Ok(())
}

static DELETIONS: AtomicU64 = AtomicU64::new(0);

/// Counts key removals, so a running session can tell that its key went.
pub fn deletions() -> u64 {
    DELETIONS.load(Ordering::Relaxed)
}
