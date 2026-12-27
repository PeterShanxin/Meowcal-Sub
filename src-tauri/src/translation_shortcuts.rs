//! Two OS-registered shortcuts on the long-lived Home HWND. No keyboard hook.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::Win32::Foundation::{ERROR_HOTKEY_ALREADY_REGISTERED, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
    MOD_SHIFT,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{WM_HOTKEY, WM_NCDESTROY};

use crate::app_state::AppState;
use crate::sync_utils::lock_or_recover;

const SUBCLASS_ID: usize = 1;
const SELECT_ID: i32 = 0x5170;
const SAVED_ID: i32 = 0x5171;
const IDS: [i32; 4] = [SELECT_ID, SAVED_ID, 0x5172, 0x5173];

mod registration;
use registration::Bindings;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TranslationShortcuts {
    pub enabled: bool,
    pub select_area: String,
    pub start_saved: String,
}

impl Default for TranslationShortcuts {
    fn default() -> Self {
        Self {
            enabled: true,
            select_area: "Ctrl+Alt+R".into(),
            start_saved: "Ctrl+Alt+T".into(),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Chord {
    modifiers: u32,
    key: u32,
}

impl Chord {
    fn parse(text: &str) -> Result<Self, &'static str> {
        let mut parts = text.split('+').peekable();
        let mut modifiers = 0;
        while parts.peek().is_some() {
            let part = parts.next().ok_or("INVALID_SHORTCUT")?;
            if parts.peek().is_none() {
                let key = match part.as_bytes() {
                    [byte @ (b'0'..=b'9' | b'A'..=b'Z')] => u32::from(*byte),
                    _ => part
                        .strip_prefix('F')
                        .and_then(|number| number.parse::<u32>().ok())
                        .filter(|number| (1..=11).contains(number))
                        .map(|number| 0x6f + number)
                        .ok_or("INVALID_SHORTCUT")?,
                };
                if modifiers & (MOD_ALT.0 | MOD_CONTROL.0) == 0
                    || (modifiers == MOD_ALT.0 && key == 0x73)
                {
                    return Err("INVALID_SHORTCUT");
                }
                return Ok(Self { modifiers, key });
            }
            let modifier = match part {
                "Alt" => MOD_ALT.0,
                "Ctrl" => MOD_CONTROL.0,
                "Shift" => MOD_SHIFT.0,
                _ => return Err("INVALID_SHORTCUT"),
            };
            if modifiers & modifier != 0 {
                return Err("INVALID_SHORTCUT");
            }
            modifiers |= modifier;
        }
        Err("INVALID_SHORTCUT")
    }

    fn matches_message(self, lparam: LPARAM) -> bool {
        let packed = lparam.0 as u32;
        (packed & (MOD_ALT.0 | MOD_CONTROL.0 | MOD_SHIFT.0)) == self.modifiers
            && (packed >> 16) == self.key
    }
}

fn requested(config: &TranslationShortcuts) -> Result<Option<[Chord; 2]>, &'static str> {
    let select = Chord::parse(&config.select_area)?;
    let saved = Chord::parse(&config.start_saved)?;
    if select == saved {
        return Err("DUPLICATE_SHORTCUT");
    }
    Ok(config.enabled.then_some([select, saved]))
}

#[derive(Default)]
pub struct ShortcutRuntime(Mutex<NativeStatus>);

#[derive(Default)]
struct NativeStatus {
    attached: bool,
    registered: Bindings,
    error: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    config: TranslationShortcuts,
    select_active: bool,
    saved_active: bool,
    select_error: Option<&'static str>,
    saved_error: Option<&'static str>,
    error: Option<&'static str>,
}

fn hwnd(app: &AppHandle) -> Result<HWND, &'static str> {
    let window = app
        .get_webview_window("main")
        .ok_or("SHORTCUT_UNAVAILABLE")?;
    window
        .hwnd()
        .map(|handle| HWND(handle.0))
        .map_err(|_| "SHORTCUT_UNAVAILABLE")
}

fn unregister(hwnd: HWND, id: i32) {
    // SAFETY: Registration and cleanup run on the owner window's thread.
    let _ = unsafe { UnregisterHotKey(Some(hwnd), id) };
}

fn registration_error(id: i32, code: windows::core::HRESULT) -> &'static str {
    if code != ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult() {
        return "SHORTCUT_UNAVAILABLE";
    }
    if id == SELECT_ID {
        "SELECT_SHORTCUT_IN_USE"
    } else {
        "SAVED_SHORTCUT_IN_USE"
    }
}

fn register(hwnd: HWND, id: i32, chord: Chord) -> Result<(), windows::core::HRESULT> {
    // SAFETY: hwnd is the live Home HWND, and this is its owning thread.
    unsafe {
        RegisterHotKey(
            Some(hwnd),
            id,
            HOT_KEY_MODIFIERS(chord.modifiers | MOD_NOREPEAT.0),
            chord.key,
        )
    }
    .map_err(|error| {
        let code = error.code();
        tracing::warn!(
            id,
            hresult = format_args!("0x{:08X}", code.0 as u32),
            "Could not register global shortcut"
        );
        code
    })
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        for key in IDS {
            unregister(hwnd, key);
        }
        // SAFETY: The app pointer was transferred when this subclass was installed.
        let _ = unsafe { RemoveWindowSubclass(hwnd, Some(on_message), id) };
        let app = unsafe { Box::from_raw(data as *mut AppHandle) };
        *lock_or_recover(&app.state::<ShortcutRuntime>().0) = NativeStatus::default();
    } else if message == WM_HOTKEY && IDS.iter().any(|key| *key as usize == wparam.0) {
        // SAFETY: The subclass owns this pointer until WM_NCDESTROY.
        let app = unsafe { &*(data as *const AppHandle) };
        let bindings = lock_or_recover(&app.state::<ShortcutRuntime>().0).registered;
        if let Some(index) = bindings.index(wparam.0 as i32) {
            let active = bindings.matches(index, lparam);
            if active && crate::window_startup::main_startup_allowed() {
                #[cfg(windows)]
                if index == 0 && crate::overlay::window_focus::keyboard::select(app) {
                    return LRESULT(0);
                }
                let action = if index == 0 { "select" } else { "continue" };
                let _ = app.emit_to("main", "translation-shortcut-invoked", action);
            }
        }
        return LRESULT(0);
    }
    // SAFETY: Forward the original message to the next handler.
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

pub fn setup(app: &AppHandle, config: &TranslationShortcuts) {
    let setup = || {
        let hwnd = hwnd(app)?;
        let data = Box::into_raw(Box::new(app.clone()));
        // SAFETY: Tauri setup runs on the Home HWND's owner thread.
        let attached =
            unsafe { SetWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID, data as usize) };
        if !attached.as_bool() {
            // SAFETY: No subclass owns the pointer after failure.
            drop(unsafe { Box::from_raw(data) });
            return Err("SHORTCUT_UNAVAILABLE");
        }
        lock_or_recover(&app.state::<ShortcutRuntime>().0).attached = true;
        let bindings =
            Bindings::default().reserve(requested(config)?, |id, chord| register(hwnd, id, chord));
        lock_or_recover(&app.state::<ShortcutRuntime>().0).registered = bindings;
        Ok(())
    };
    if let Err(error) = setup() {
        lock_or_recover(&app.state::<ShortcutRuntime>().0).error = Some(error);
    }
}

fn status(app: &AppHandle, state: &AppState) -> ShortcutStatus {
    let config = lock_or_recover(&state.config).translation_shortcuts.clone();
    let runtime = app.state::<ShortcutRuntime>();
    let native = lock_or_recover(&runtime.0);
    ShortcutStatus {
        config,
        select_active: native.registered.active(0),
        saved_active: native.registered.active(1),
        select_error: native.registered.error(0),
        saved_error: native.registered.error(1),
        error: native.error,
    }
}

fn require_home(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("SHORTCUT_UNAVAILABLE".into())
    }
}

#[tauri::command]
pub async fn get_translation_shortcuts(
    app: AppHandle,
    state: State<'_, AppState>,
    window: tauri::WebviewWindow,
) -> Result<ShortcutStatus, String> {
    require_home(&window)?;
    state.startup_gate.wait_until_ready().await?;
    Ok(status(&app, &state))
}

async fn on_home<T: Send + 'static>(
    app: &AppHandle,
    change: impl FnOnce(HWND, &mut Bindings) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = hwnd(&handle).and_then(|hwnd| {
            let runtime = handle.state::<ShortcutRuntime>();
            let mut native = lock_or_recover(&runtime.0);
            if !native.attached {
                return Err("SHORTCUT_UNAVAILABLE");
            }
            let value = change(hwnd, &mut native.registered)?;
            native.error = None;
            Ok(value)
        });
        let _ = send.send(result);
    })
    .map_err(|_| "SHORTCUT_UNAVAILABLE".to_string())?;
    receive
        .await
        .map_err(|_| "SHORTCUT_UNAVAILABLE".to_string())?
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn set_translation_shortcuts(
    app: AppHandle,
    state: State<'_, AppState>,
    config: TranslationShortcuts,
    window: tauri::WebviewWindow,
) -> Result<ShortcutStatus, String> {
    require_home(&window)?;
    state.startup_gate.wait_until_ready().await?;
    let pair = requested(&config).map_err(str::to_string)?;
    let _save = state.settings_save.lock().await;
    let enabling = config.enabled && !lock_or_recover(&state.config).translation_shortcuts.enabled;
    let candidate = on_home(&app, move |hwnd, current| {
        let next = current.reserve(pair, |id, chord| register(hwnd, id, chord));
        current.check(next, enabling, |id| unregister(hwnd, id))
    })
    .await?;
    let save_handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let state = save_handle.state::<AppState>();
        crate::config_save::update_live(
            &state.config,
            |live| live.translation_shortcuts = config,
            |live| crate::config::save_config(&save_handle, live),
        )
    })
    .await;
    let saved = matches!(result, Ok(Ok(_)));
    on_home(&app, move |hwnd, current| {
        current.finish(candidate, saved, |id| unregister(hwnd, id));
        Ok(())
    })
    .await?;
    if !saved {
        return Err("SHORTCUT_SAVE_FAILED".into());
    }
    Ok(status(&app, &state))
}

#[cfg(test)]
#[path = "translation_shortcuts_tests.rs"]
mod tests;
