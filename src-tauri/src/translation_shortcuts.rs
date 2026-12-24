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
const IDS: [i32; 2] = [SELECT_ID, SAVED_ID];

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
    registered: Option<[Chord; 2]>,
    error: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    config: TranslationShortcuts,
    active: bool,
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

fn unregister(hwnd: HWND) {
    for id in IDS {
        // SAFETY: Registration and cleanup run on the owner window's thread.
        let _ = unsafe { UnregisterHotKey(Some(hwnd), id) };
    }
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

fn register(hwnd: HWND, bindings: [Chord; 2]) -> Result<(), &'static str> {
    for (id, chord) in IDS.into_iter().zip(bindings) {
        // SAFETY: hwnd is the live Home HWND, and this is its owning thread.
        if let Err(error) = unsafe {
            RegisterHotKey(
                Some(hwnd),
                id,
                HOT_KEY_MODIFIERS(chord.modifiers | MOD_NOREPEAT.0),
                chord.key,
            )
        } {
            let code = error.code();
            tracing::warn!(
                action = if id == SELECT_ID {
                    "select"
                } else {
                    "continue"
                },
                hresult = format_args!("0x{:08X}", code.0 as u32),
                "Could not register global shortcut"
            );
            unregister(hwnd);
            return Err(registration_error(id, code));
        }
    }
    Ok(())
}

fn apply(
    app: &AppHandle,
    config: &TranslationShortcuts,
    keep_working_pair: bool,
) -> Result<(), &'static str> {
    let requested = requested(config)?;
    let runtime = app.state::<ShortcutRuntime>();
    let mut native = lock_or_recover(&runtime.0);
    if !native.attached {
        return Err("SHORTCUT_UNAVAILABLE");
    }
    if native.registered == requested {
        native.error = None;
        return Ok(());
    }

    let hwnd = hwnd(app)?;
    native.replace(
        requested,
        keep_working_pair,
        || unregister(hwnd),
        |bindings| register(hwnd, bindings),
    )
}

impl NativeStatus {
    fn replace(
        &mut self,
        requested: Option<[Chord; 2]>,
        keep_working_pair: bool,
        unregister: impl FnOnce(),
        register: impl Fn([Chord; 2]) -> Result<(), &'static str>,
    ) -> Result<(), &'static str> {
        let previous = self.registered.take();
        if previous.is_some() {
            unregister();
        }
        if let Some(bindings) = requested {
            if let Err(error) = register(bindings) {
                self.registered =
                    previous.filter(|bindings| keep_working_pair && register(*bindings).is_ok());
                self.error = self.registered.is_none().then_some(error);
                return Err(error);
            }
        }
        self.registered = requested;
        self.error = None;
        Ok(())
    }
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
        unregister(hwnd);
        // SAFETY: The app pointer was transferred when this subclass was installed.
        let _ = unsafe { RemoveWindowSubclass(hwnd, Some(on_message), id) };
        let app = unsafe { Box::from_raw(data as *mut AppHandle) };
        *lock_or_recover(&app.state::<ShortcutRuntime>().0) = NativeStatus::default();
    } else if message == WM_HOTKEY {
        let index = match wparam.0 {
            value if value == SELECT_ID as usize => Some(0),
            value if value == SAVED_ID as usize => Some(1),
            _ => None,
        };
        if let Some(index) = index {
            // SAFETY: The subclass owns this pointer until WM_NCDESTROY.
            let app = unsafe { &*(data as *const AppHandle) };
            let active = lock_or_recover(&app.state::<ShortcutRuntime>().0)
                .registered
                .is_some_and(|bindings| bindings[index].matches_message(lparam));
            if active && crate::window_startup::main_startup_allowed() {
                #[cfg(windows)]
                if index == 0 && crate::overlay::window_focus::keyboard::select(app) {
                    return LRESULT(0);
                }
                let action = if index == 0 { "select" } else { "continue" };
                let _ = app.emit_to("main", "translation-shortcut-invoked", action);
            }
            return LRESULT(0);
        }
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
        apply(app, config, false)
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
        active: native.registered.is_some(),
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

async fn apply_from_command(
    app: &AppHandle,
    config: TranslationShortcuts,
    keep_working_pair: bool,
) -> Result<(), String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = send.send(apply(&handle, &config, keep_working_pair));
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
    requested(&config).map_err(str::to_string)?;
    let _save = state.settings_save.lock().await;
    let previous = lock_or_recover(&state.config).translation_shortcuts.clone();
    apply_from_command(&app, config.clone(), true).await?;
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
    if !matches!(result, Ok(Ok(_))) {
        let _ = apply_from_command(&app, previous, false).await;
        return Err("SHORTCUT_SAVE_FAILED".into());
    }
    Ok(status(&app, &state))
}

#[cfg(test)]
#[path = "translation_shortcuts_tests.rs"]
mod tests;
