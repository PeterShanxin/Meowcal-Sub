use super::*;

#[test]
fn defaults_are_enabled_and_resolve_to_distinct_ctrl_alt_letters() {
    let default = TranslationShortcuts::default();
    let bindings = requested(&default).unwrap().unwrap();
    let modifiers = MOD_CONTROL.0 | MOD_ALT.0;
    assert_eq!(
        bindings,
        [
            Chord {
                modifiers,
                key: u32::from(b'R'),
            },
            Chord {
                modifiers,
                key: u32::from(b'T'),
            },
        ]
    );
    assert!(bindings[0].matches_message(LPARAM((isize::from(b'R') << 16) | modifiers as isize)));
    assert!(!bindings[0].matches_message(LPARAM((isize::from(b'T') << 16) | modifiers as isize)));
}

#[test]
fn saved_bindings_and_disabled_state_are_not_reset_to_defaults() {
    let saved: TranslationShortcuts =
        serde_json::from_str(r#"{"enabled":false,"selectArea":"Alt+1","startSaved":"Alt+8"}"#)
            .unwrap();
    assert_eq!(saved.select_area, "Alt+1");
    assert_eq!(saved.start_saved, "Alt+8");
    assert_eq!(requested(&saved), Ok(None));
    assert_eq!(
        serde_json::from_str::<TranslationShortcuts>("{}").unwrap(),
        TranslationShortcuts::default()
    );
}

#[test]
fn only_already_registered_is_reported_as_a_conflict() {
    let occupied = ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult();
    assert_eq!(
        registration_error(SELECT_ID, occupied),
        "SELECT_SHORTCUT_IN_USE"
    );
    assert_eq!(
        registration_error(SAVED_ID, occupied),
        "SAVED_SHORTCUT_IN_USE"
    );
    let access_denied = windows::Win32::Foundation::ERROR_ACCESS_DENIED.to_hresult();
    assert_eq!(
        registration_error(SELECT_ID, access_denied),
        "SHORTCUT_UNAVAILABLE"
    );
    assert_eq!(
        registration_error(SAVED_ID, access_denied),
        "SHORTCUT_UNAVAILABLE"
    );
}

#[test]
fn no_bare_keys_reserved_functions_or_duplicate_bindings() {
    for bad in [
        "F1",
        "Alt+F12",
        "Alt+F4",
        "Win+1",
        "Alt+Alt+1",
        "Alt+Delete",
    ] {
        assert_eq!(Chord::parse(bad), Err("INVALID_SHORTCUT"));
    }
    assert_eq!(
        requested(&TranslationShortcuts {
            select_area: "Alt+Ctrl+1".into(),
            start_saved: "Ctrl+Alt+1".into(),
            ..TranslationShortcuts::default()
        }),
        Err("DUPLICATE_SHORTCUT")
    );
}

#[test]
fn failed_restore_never_reactivates_an_unsaved_pair() {
    let persisted = requested(&TranslationShortcuts::default())
        .unwrap()
        .unwrap();
    let unsaved = requested(&TranslationShortcuts {
        select_area: "Alt+1".into(),
        ..TranslationShortcuts::default()
    })
    .unwrap()
    .unwrap();
    let mut native = NativeStatus {
        attached: true,
        registered: Some(unsaved),
        error: None,
    };
    let released = std::cell::Cell::new(false);
    let result = native.replace(
        Some(persisted),
        false,
        || released.set(true),
        |attempted| {
            assert_eq!(attempted, persisted);
            Err("SELECT_SHORTCUT_IN_USE")
        },
    );
    assert!(released.get());
    assert_eq!(result, Err("SELECT_SHORTCUT_IN_USE"));
    assert_eq!(native.registered, None);
    assert_eq!(native.error, Some("SELECT_SHORTCUT_IN_USE"));
}
