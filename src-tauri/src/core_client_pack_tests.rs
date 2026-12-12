use super::*;

fn pack_process_is_running() -> bool {
    PACK_INSTALL
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap()
        .is_some()
}

#[test]
fn a_pack_download_outlives_an_engine_restart_and_ends_with_a_storage_change() {
    let _readiness = hold_readiness();
    let slot = PACK_INSTALL.get_or_init(|| Mutex::new(None));
    *slot.lock().unwrap() = Some(transport::tests::fixture("stall").unwrap());
    restart_engines();
    assert!(
        pack_process_is_running(),
        "a CPU-only change keeps the download"
    );
    release_pack_process();
    assert!(
        !pack_process_is_running(),
        "a finished request frees the slot"
    );
    assert!(!process_started_for_storage_change());

    *slot.lock().unwrap() = Some(transport::tests::fixture("stall").unwrap());
    restart_owned();
    assert!(
        !pack_process_is_running(),
        "a new storage root ends the download"
    );
    recovery::clear_failure();
}

fn process_started_for_storage_change() -> bool {
    [&TRANSLATION, &OCR, &PACK_INSTALL].iter().any(|slot| {
        slot.get()
            .and_then(|slot| slot.lock().ok())
            .is_some_and(|slot| slot.is_some())
    })
}
