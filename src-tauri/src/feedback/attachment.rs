use std::fs::File;
use std::io::Read;
use tauri::ipc::Response;
use tauri_plugin_dialog::DialogExt;

const LIMIT: u64 = 16 << 20;

#[tauri::command]
pub async fn feedback_pick_attachment(window: tauri::WebviewWindow) -> Result<Response, String> {
    super::require_main(&window)?;
    tokio::task::spawn_blocking(move || {
        let chosen = window
            .dialog()
            .file()
            .set_parent(&window)
            .blocking_pick_file();
        let Some(chosen) = chosen else {
            return Ok(Response::new(vec![]));
        };
        let path = chosen.into_path().map_err(|_| "FEEDBACK_FILE_READ")?;
        read_attachment(&path).map(Response::new)
    })
    .await
    .map_err(|_| "FEEDBACK_FILE_READ".to_owned())?
}

fn read_attachment(path: &std::path::Path) -> Result<Vec<u8>, String> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("FEEDBACK_FILE_NAME")?;
    if !crate::feedback_send::valid_name(name) {
        return Err("FEEDBACK_FILE_NAME".into());
    }
    let file = File::open(path).map_err(|_| "FEEDBACK_FILE_READ")?;
    let metadata = file.metadata().map_err(|_| "FEEDBACK_FILE_READ")?;
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("FEEDBACK_TOO_LARGE".into());
    }
    let mut bytes = Vec::with_capacity(2 + name.len() + metadata.len() as usize);
    bytes.extend_from_slice(&(name.len() as u16).to_be_bytes());
    bytes.extend_from_slice(name.as_bytes());
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "FEEDBACK_FILE_READ")?;
    if bytes.len() - 2 - name.len() > LIMIT as usize {
        return Err("FEEDBACK_TOO_LARGE".into());
    }
    Ok(bytes)
}
