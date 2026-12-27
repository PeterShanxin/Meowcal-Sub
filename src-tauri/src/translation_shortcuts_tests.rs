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

fn defaults() -> Option<[Chord; 2]> {
    requested(&TranslationShortcuts::default()).unwrap()
}

impl Bindings {
    fn action(&self, id: i32, message: LPARAM) -> Option<usize> {
        self.index(id).filter(|index| self.matches(*index, message))
    }
}

fn message(key: u8) -> LPARAM {
    LPARAM((isize::from(key) << 16) | (MOD_CONTROL.0 | MOD_ALT.0) as isize)
}

#[test]
fn occupied_saved_key_keeps_select_registered() {
    let native = Bindings::default().reserve(defaults(), |id, _| {
        if id == SAVED_ID {
            Err(ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult())
        } else {
            Ok(())
        }
    });
    assert_eq!(native.error(1), Some("SAVED_SHORTCUT_IN_USE"));
    assert_eq!(native.action(SELECT_ID, message(b'R')), Some(0));
    assert_eq!(native.action(SELECT_ID, message(b'T')), None);
    assert_eq!(native.action(SAVED_ID, message(b'T')), None);
}

#[test]
fn occupied_select_key_allows_saved_key_and_disable_releases_it() {
    let mut current = Bindings::default();
    let next = current.reserve(defaults(), |id, _| {
        if id == SELECT_ID {
            Err(ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult())
        } else {
            Ok(())
        }
    });
    let next = current.check(next, true, |_| unreachable!()).unwrap();
    assert_eq!(next.error(0), Some("SELECT_SHORTCUT_IN_USE"));
    assert_eq!(next.action(SAVED_ID, message(b'T')), Some(1));
    assert_eq!(next.action(SELECT_ID, message(b'T')), None);
    current.finish(next, true, |_| unreachable!());
    let disabled = current.reserve(None, |_, _| unreachable!());
    let mut released = vec![];
    current.finish(disabled, true, |id| released.push(id));
    assert_eq!(released, [SAVED_ID]);
    assert_eq!(current, Bindings::default());
}

fn custom() -> Option<[Chord; 2]> {
    requested(&TranslationShortcuts {
        select_area: "Alt+1".into(),
        start_saved: "Alt+2".into(),
        enabled: true,
    })
    .unwrap()
}

#[test]
fn taken_default_releases_only_the_new_reservation_even_with_one_live_key() {
    for partial in [true, false] {
        let current = Bindings::default().reserve(custom(), |id, _| {
            if partial && id == SELECT_ID {
                Err(ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult())
            } else {
                Ok(())
            }
        });
        let mut reserved = vec![];
        let next = current.reserve(defaults(), |id, chord| {
            if chord.key == u32::from(b'T') {
                return Err(ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult());
            }
            reserved.push(id);
            Ok(())
        });
        let mut released = vec![];
        assert_eq!(
            current.check(next, false, |id| released.push(id)),
            Err("SAVED_SHORTCUT_IN_USE")
        );
        assert_eq!(released, reserved);
        assert!(!released.contains(&SAVED_ID));
        assert_eq!(current.active(0), !partial);
        assert!(current.active(1));
    }
}

#[test]
fn restore_commits_only_after_save_and_rollback_keeps_all_original_ids() {
    for saved in [false, true] {
        let mut current = Bindings::default().reserve(custom(), |_, _| Ok(()));
        let original = current;
        let next = current.reserve(defaults(), |_, _| Ok(()));
        let next = current.check(next, false, |_| unreachable!()).unwrap();
        let mut released = vec![];
        current.finish(next, saved, |id| released.push(id));
        if saved {
            assert_eq!(released, [SELECT_ID, SAVED_ID]);
            assert_eq!(current.action(IDS[2], message(b'R')), Some(0));
            assert_eq!(current.action(IDS[3], message(b'T')), Some(1));
            assert_eq!(current.action(SELECT_ID, message(b'R')), None);
        } else {
            assert_eq!(released, [IDS[2], IDS[3]]);
            assert_eq!(current, original);
        }
    }
}

#[test]
fn swapped_keys_reuse_registrations_and_route_by_current_action() {
    let mut current = Bindings::default().reserve(defaults(), |_, _| Ok(()));
    let [select, saved] = defaults().unwrap();
    let swapped = current.reserve(Some([saved, select]), |_, _| unreachable!());
    let swapped = current.check(swapped, false, |_| unreachable!()).unwrap();
    current.finish(swapped, true, |_| unreachable!());
    assert_eq!(current.action(SAVED_ID, message(b'T')), Some(0));
    assert_eq!(current.action(SELECT_ID, message(b'R')), Some(1));
}

fn edit_with_conflict(blocked: usize) {
    let mut pair = defaults().unwrap();
    let taken = pair[blocked];
    let working = 1 - blocked;
    let register = |_, chord| {
        if chord == taken {
            Err(ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult())
        } else {
            Ok(())
        }
    };
    let mut current = Bindings::default().reserve(Some(pair), register);
    let error = current.error(blocked);
    pair[working] = Chord::parse("Ctrl+Alt+X").unwrap();
    let next = current.reserve(Some(pair), register);
    let mut released = vec![];
    let next = current.check(next, false, |id| released.push(id)).unwrap();
    assert!(released.is_empty());
    current.finish(next, true, |id| released.push(id));
    assert_eq!(released, [IDS[working]]);
    assert_eq!(current.error(blocked), error);
    assert_eq!(current.error(working), None);
    assert!(!current.active(blocked));
    assert!(current.matches(working, message(b'X')));

    // Swapping would put the occupied combination on the working action.
    let swapped = current.reserve(Some([pair[1], pair[0]]), register);
    assert_eq!(
        current.check(swapped, false, |_| unreachable!()),
        Err(registration_error(
            IDS[working],
            ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult()
        ))
    );

    // A new conflict on either field must still reject that edit.
    for changed in [working, blocked] {
        let mut rejected = pair;
        rejected[changed] = Chord::parse("Alt+9").unwrap();
        let occupied = ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult();
        let next = current.reserve(Some(rejected), |_, _| Err(occupied));
        assert_eq!(
            current.check(next, false, |_| unreachable!()),
            Err(registration_error(IDS[changed], occupied))
        );
    }
}

#[test]
fn edit_select_while_saved_is_taken() {
    edit_with_conflict(1);
}

#[test]
fn edit_saved_while_select_is_taken() {
    edit_with_conflict(0);
}
