//! Native shell visibility and keyboard focus for the subtitle overlay.
//!
//! Tao clears its initial `focus: false` marker after window creation. Its later
//! show and cursor-style changes use SW_SHOW, which activates a focusable window.
//! Keep Tao's `focusable: false` policy for those operations, then remove the
//! native no-activate flag so an explicit click can focus the WebView. Keep the
//! tool-window style through Tao's updates. Chromium also excludes tool windows
//! when deciding whether a monitor-sized window occludes the video behind it.

#[cfg(windows)]
#[path = "keyboard.rs"]
pub(crate) mod keyboard;
#[cfg(windows)]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(windows)]
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, STYLESTRUCT, WM_NCDESTROY, WM_STYLECHANGING,
    WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

/// Runs on the overlay's owning thread during Tauri setup, while it is hidden.
pub fn setup(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let Some(window) = super::get_overlay_window(app) else {
        tracing::warn!("Overlay window not found; shell and close policies not applied");
        return;
    };
    #[cfg(windows)]
    {
        // SAFETY: Tauri setup runs on the HWND's owner thread.
        let result = window.hwnd().map_err(|e| e.to_string()).and_then(|hwnd| {
            keyboard::listen(app, HWND(hwnd.0));
            unsafe { install_switcher_policy(HWND(hwnd.0)) }
        });
        if let Err(error) = result {
            tracing::warn!(%error, "Could not keep the overlay out of the window switcher");
        }
    }

    let target = window.clone();
    window.on_window_event(move |event| {
        // The WebView reports a loss of focus for moves inside this window too,
        // such as the one the keyboard shortcut makes. Only a real switch away counts.
        if matches!(event, tauri::WindowEvent::Focused(false)) && !in_foreground(&target) {
            let _ = target.emit_to("overlay", "overlay-focus-lost", ());
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            // Alt+F4 must stop the session through the toolbar rather than
            // destroy the reusable renderer while capture continues.
            api.prevent_close();
            let _ = target.emit("overlay-exit-requested", ());
        }
    });
}

#[cfg(windows)]
fn in_foreground(window: &tauri::WebviewWindow) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    // SAFETY: The query takes no arguments and only its value is compared.
    window
        .hwnd()
        .is_ok_and(|hwnd| hwnd.0 == unsafe { GetForegroundWindow() }.0)
}

#[cfg(not(windows))]
fn in_foreground(_window: &tauri::WebviewWindow) -> bool {
    false
}

#[cfg(windows)]
unsafe fn install_switcher_policy(hwnd: HWND) -> Result<(), String> {
    if !unsafe { SetWindowSubclass(hwnd, Some(keep_tool_window), 0, 0) }.as_bool() {
        return Err("Failed to install overlay tool-window policy".into());
    }
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
    unsafe { SetWindowLongPtrW(hwnd, GWL_EXSTYLE, tool_window_style(style) as isize) };
    Ok(())
}

#[cfg(windows)]
fn tool_window_style(style: u32) -> u32 {
    (style | WS_EX_TOOLWINDOW.0) & !WS_EX_APPWINDOW.0
}

#[cfg(windows)]
unsafe extern "system" fn keep_tool_window(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if message == windows::Win32::UI::WindowsAndMessaging::WM_ACTIVATE && wparam.0 & 0xffff == 0 {
        keyboard::forget();
    } else if message == WM_STYLECHANGING && wparam.0 as i32 == GWL_EXSTYLE.0 {
        // SAFETY: Win32 supplies a writable STYLESTRUCT for this message.
        let styles = unsafe { &mut *(lparam.0 as *mut STYLESTRUCT) };
        // Tao rebuilds the extended style from its own flags before show and
        // cursor updates. Apply the shell policy before the style takes effect.
        styles.styleNew = tool_window_style(styles.styleNew);
    } else if message == WM_NCDESTROY {
        let _ = unsafe { RemoveWindowSubclass(hwnd, Some(keep_tool_window), id) };
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[cfg(windows)]
pub fn allow_interaction(window: &tauri::WebviewWindow) -> Result<(), String> {
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            if let Err(error) = apply(&target) {
                tracing::warn!("Failed to enable overlay keyboard interaction: {error}");
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
fn apply(window: &tauri::WebviewWindow) -> Result<(), String> {
    use raw_window_handle::HasWindowHandle;

    let handle = window.window_handle().map_err(|e| e.to_string())?;
    let raw_window_handle::RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return Err("Window handle is not Win32".to_string());
    };

    // SAFETY: the HWND is borrowed from the live Tauri window. Only the
    // activation policy bit changes; layering and click-through are preserved.
    unsafe {
        allow_hwnd_interaction(HWND(handle.hwnd.get() as *mut _));
    }
    Ok(())
}

#[cfg(windows)]
unsafe fn allow_hwnd_interaction(hwnd: HWND) {
    let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    let interactive = style & !(WS_EX_NOACTIVATE.0 as isize);
    if style != interactive {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, interactive);
    }
}

#[cfg(not(windows))]
pub fn allow_interaction(_window: &tauri::WebviewWindow) -> Result<(), String> {
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::{allow_hwnd_interaction, install_switcher_policy};
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE,
        WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
    };

    #[test]
    fn keyboard_policy_keeps_overlay_out_of_switcher() {
        // SAFETY: this test owns the hidden window and destroys it before return.
        unsafe {
            let tao_style = WS_EX_NOACTIVATE
                | WS_EX_LAYERED
                | WS_EX_TRANSPARENT
                | WS_EX_NOREDIRECTIONBITMAP
                | WS_EX_APPWINDOW;
            let hwnd = CreateWindowExW(
                tao_style,
                w!("STATIC"),
                w!("Overlay focus test"),
                WS_POPUP,
                0,
                0,
                100,
                100,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let installed = install_switcher_policy(hwnd);
            let before_rewrite = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, tao_style.0 as isize);
            let after_rewrite = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            allow_hwnd_interaction(hwnd);
            let after = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            // Tao drops both bits on entry to the frame, plate or toolbar.
            // A click-through-only test would miss an occluder during hover.
            let pointer_bits = (WS_EX_TRANSPARENT | WS_EX_LAYERED).0;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (tao_style.0 & !pointer_bits) as isize);
            let hover = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, tao_style.0 as isize);
            let leave = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            DestroyWindow(hwnd).unwrap();
            assert_ne!(hover & WS_EX_TOOLWINDOW.0, 0);
            assert_ne!(hover & WS_EX_NOREDIRECTIONBITMAP.0, 0);
            assert_eq!(hover & (WS_EX_APPWINDOW.0 | pointer_bits), 0);
            assert_eq!(leave, after_rewrite);
            installed.unwrap();
            assert_eq!(after_rewrite, before_rewrite);
            assert_ne!(after_rewrite & WS_EX_NOACTIVATE.0 as isize, 0);
            assert_eq!(after, after_rewrite & !(WS_EX_NOACTIVATE.0 as isize));
            assert_eq!(after & WS_EX_NOACTIVATE.0 as isize, 0);
            assert_eq!(after & WS_EX_APPWINDOW.0 as isize, 0);
            assert_ne!(after & WS_EX_TOOLWINDOW.0 as isize, 0);
            let preserved = (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOREDIRECTIONBITMAP).0;
            assert_eq!(after & preserved as isize, preserved as isize);
        }
    }
}
