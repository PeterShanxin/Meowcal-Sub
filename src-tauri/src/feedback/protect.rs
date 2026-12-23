//! User-scoped protection: only the same Windows account can read the bytes again.
use std::io;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

type Blob = CRYPT_INTEGER_BLOB;

pub(super) fn protect(bytes: &[u8]) -> io::Result<Vec<u8>> {
    // SAFETY: `convert` passes blobs that live for the whole call.
    convert(bytes, |input, output| unsafe {
        CryptProtectData(
            input,
            PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            output,
        )
    })
}

pub(super) fn unprotect(bytes: &[u8]) -> io::Result<Vec<u8>> {
    // SAFETY: `convert` passes blobs that live for the whole call.
    convert(bytes, |input, output| unsafe {
        CryptUnprotectData(
            input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            output,
        )
    })
}

fn convert(
    bytes: &[u8],
    call: impl FnOnce(&Blob, &mut Blob) -> windows::core::Result<()>,
) -> io::Result<Vec<u8>> {
    let input = Blob {
        cbData: u32::try_from(bytes.len()).map_err(io::Error::other)?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = Blob::default();
    call(&input, &mut output).map_err(io::Error::other)?;
    if output.pbData.is_null() {
        return Err(io::ErrorKind::OutOfMemory.into());
    }
    // SAFETY: On success Windows returns a buffer of `cbData` bytes, which is freed once.
    unsafe {
        let copy = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(copy)
    }
}
