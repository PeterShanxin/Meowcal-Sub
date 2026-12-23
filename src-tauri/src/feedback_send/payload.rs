use super::{FeedbackRequest, INVALID, LARGE};
use age::x25519::Recipient;
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Write};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

pub(super) const ARCHIVE_LIMIT: usize = 16 << 20;
const PUBLIC_LIMIT: usize = 20 << 20;
const FILE_LIMIT: usize = 10 << 20;
const IPC_HEADER_LIMIT: usize = 128 << 10;
pub(super) const IPC_LIMIT: usize = 4 + IPC_HEADER_LIMIT + ARCHIVE_LIMIT + PUBLIC_LIMIT;
const NOT_SAVED: &str = "This report was sent again after the app had closed. \
    Some encrypted items were not saved with the draft and are missing here.\n";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct FileMeta {
    pub(super) name: String,
    #[serde(rename = "type")]
    mime: String,
    size: usize,
}

#[derive(Serialize)]
struct PublicMetadata<'a> {
    title: &'a str,
    description: &'a str,
    basic: bool,
    encrypted: usize,
    files: &'a [FileMeta],
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 120
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
}

fn matches_type(bytes: &[u8], mime: &str) -> bool {
    match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        "image/gif" => bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"),
        "application/octet-stream" => true,
        _ => false,
    }
}

fn check_refs(description: &str, count: usize) -> bool {
    description.match_indices("attachment:").all(|(i, prefix)| {
        if i > 0 {
            let before = description.as_bytes()[i - 1];
            if before.is_ascii_alphanumeric() || before == b'_' {
                return true;
            }
        }
        let suffix = &description[i + prefix.len()..];
        let digits = suffix.bytes().take_while(u8::is_ascii_digit).count();
        digits == 0 || suffix[..digits].parse::<usize>().is_ok_and(|n| n < count)
    })
}

pub(super) fn decode(bytes: &[u8]) -> Result<(FeedbackRequest, &[u8]), String> {
    if bytes.len() > IPC_LIMIT {
        return Err(LARGE.into());
    }
    let (len, rest) = bytes.split_at_checked(4).ok_or(INVALID)?;
    let len = u32::from_be_bytes(len.try_into().map_err(|_| INVALID)?) as usize;
    if len > IPC_HEADER_LIMIT {
        return Err(LARGE.into());
    }
    let (json, data) = rest.split_at_checked(len).ok_or(INVALID)?;
    let req: FeedbackRequest = serde_json::from_slice(json).map_err(|_| INVALID)?;
    req.validate()?;
    Ok((req, data))
}

fn take_files<'a>(
    files: &[FileMeta],
    mut data: &'a [u8],
    public: bool,
) -> Result<(usize, &'a [u8]), String> {
    let start = data.len();
    for file in files {
        if !valid_name(&file.name) {
            return Err("FEEDBACK_FILE_NAME".into());
        }
        if public && !(1..=FILE_LIMIT).contains(&file.size) {
            return Err("FEEDBACK_PUBLIC_FILE_SIZE".into());
        }
        let (bytes, rest) = data.split_at_checked(file.size).ok_or(INVALID)?;
        if public && !matches_type(bytes, &file.mime) {
            return Err("FEEDBACK_FILE_TYPE".into());
        }
        data = rest;
    }
    let size = start - data.len();
    if public && size > PUBLIC_LIMIT {
        return Err("FEEDBACK_PUBLIC_TOTAL".into());
    }
    if !public && size > ARCHIVE_LIMIT {
        return Err(LARGE.into());
    }
    Ok((size, data))
}

fn seal(
    recipient: &Recipient,
    files: Vec<(String, Vec<u8>)>,
    private: &[FileMeta],
    mut bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let mut size = bytes.len();
    for (name, data) in files {
        size = size.checked_add(data.len()).ok_or(LARGE)?;
        if size > ARCHIVE_LIMIT {
            return Err(LARGE.into());
        }
        zip.start_file(name, options).map_err(|_| INVALID)?;
        zip.write_all(&data).map_err(|_| INVALID)?;
    }
    for (index, file) in private.iter().enumerate() {
        // Separate folders preserve equal basenames and keep them apart from diagnostics.
        let name = format!("attachments/{}/{}", index + 1, file.name);
        zip.start_file(name, options).map_err(|_| INVALID)?;
        let (data, rest) = bytes.split_at_checked(file.size).ok_or(INVALID)?;
        zip.write_all(data).map_err(|_| INVALID)?;
        bytes = rest;
    }
    let plaintext = zip.finish().map_err(|_| INVALID)?.into_inner();
    if plaintext.len() > ARCHIVE_LIMIT {
        return Err(LARGE.into());
    }
    let ciphertext = age::encrypt(recipient, &plaintext).map_err(|_| "FEEDBACK_ENCRYPTION")?;
    if ciphertext.len() > ARCHIVE_LIMIT {
        return Err(LARGE.into());
    }
    Ok(ciphertext)
}

pub(super) fn build(
    req: &FeedbackRequest,
    data: &[u8],
    recipient: &Recipient,
) -> Result<Vec<u8>, String> {
    let kept = req.material_ids.len() + req.private_files.len();
    let encrypted = req.resend.as_ref().map_or(kept, |resend| resend.encrypted);
    if encrypted > 64 {
        return Err("FEEDBACK_PRIVATE_COUNT".into());
    }
    if req.files.len() > 8 {
        return Err("FEEDBACK_PUBLIC_COUNT".into());
    }
    if !check_refs(&req.description, req.files.len()) {
        return Err("FEEDBACK_REFERENCE".into());
    }
    let (public_size, private) = take_files(&req.files, data, true)?;
    let (_, tail) = take_files(&req.private_files, private, false)?;
    if !tail.is_empty() {
        return Err(INVALID.into());
    }
    let metadata = serde_json::to_vec(&PublicMetadata {
        title: req.public_report.title.trim(),
        description: req.description.trim(),
        basic: req.public_report.basic,
        encrypted,
        files: &req.files,
    })
    .map_err(|_| INVALID)?;
    if metadata.len() > 65536 {
        return Err(LARGE.into());
    }
    let ciphertext = if encrypted > 0 {
        let selected = if encrypted > kept {
            // The receiver uses this archive only if the first one never arrived.
            vec![("items-not-saved.txt".into(), NOT_SAVED.into())]
        } else if req.material_ids.is_empty() {
            vec![]
        } else {
            crate::feedback::selected_files(&req.snapshot_id, &req.material_ids)?
        };
        seal(recipient, selected, &req.private_files, private)?
    } else {
        vec![]
    };
    let mut output = Vec::with_capacity(4 + metadata.len() + public_size + ciphertext.len());
    output.extend_from_slice(&(metadata.len() as u32).to_be_bytes());
    output.extend(metadata);
    output.extend_from_slice(&data[..public_size]);
    output.extend(ciphertext);
    Ok(output)
}
