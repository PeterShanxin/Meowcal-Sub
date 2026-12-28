use super::*;

#[tokio::test]
async fn startup_checks_the_legacy_cache_and_default_partitions_when_disconnected() {
    for layout in ["meowcal-sub", "sub1", "sub2"] {
        let dir = temp();
        let old = dir.join("offline");
        let (manifest, paths, _) = fixture(&old);
        let base = dir.join("default");
        let legacy = layout == "meowcal-sub";
        let target = if legacy {
            dir.join("app/meowcal-sub")
        } else {
            storage::resolve_root(layout, "development", Some(&base)).unwrap()
        };
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::rename(&paths.root, &target).unwrap();
        fs::remove_dir_all(&old).unwrap();
        let scan = || places(&dir, &old).scan(&manifest);
        let found = scan().await.unwrap();
        let imports: Vec<_> = legacy.then_some(target.clone()).into_iter().collect();
        assert_eq!(found.complete, [(Some(base), imports)]);
        fs::write(
            target.join(paths.model.strip_prefix(&paths.root).unwrap()),
            b"other",
        )
        .unwrap();
        assert!(scan().await.unwrap().complete.is_empty());
    }
}

#[test]
fn explicit_install_keeps_the_app_cache_even_without_a_complete_copy() {
    let temp = temp();
    let old = temp.join("old");
    let cache = temp.join("cache");
    let (_, _, saved) = fixture(&old);
    fs::remove_dir_all(&old).unwrap();
    let (_, sources) = crate::engine_recovery::install_roots(&saved, &cache);
    assert_eq!(sources, vec![old, cache]);
}

#[tokio::test]
async fn setup_rechecks_the_model_after_review_for_missing_or_equal_size_replacements() {
    let temp = temp();
    let base = temp.join("cache");
    let (manifest, paths, saved) = fixture(&base);
    let state = AppState::default();
    fs::remove_file(&paths.executable).unwrap();
    let found = candidate(&saved, &base, "development", &manifest).unwrap();
    for missing in [true, false] {
        fs::write(&paths.model, b"model").unwrap();
        let result = verify(&found, &manifest, &state).await;
        assert_eq!(result.unwrap_err(), "ENGINE_FOLDER_RUNTIME");
        assert_eq!(
            setup_model(&state, &manifest).await.as_ref(),
            Some(&paths.root)
        );
        if missing {
            fs::remove_file(&paths.model).unwrap();
        } else {
            fs::write(&paths.model, b"other").unwrap();
        }
        assert!(setup_model(&state, &manifest).await.is_none());
    }
}

#[tokio::test]
async fn a_new_rejected_choice_forgets_the_previous_model() {
    let temp = temp();
    let old = temp.join("old");
    let (_, _, saved) = fixture(&old);
    let moved = temp.join("moved");
    fs::rename(&old, &moved).unwrap();
    let state = AppState::default();
    *lock_or_recover(&state.setup_model_source) = Some(moved);
    assert!(locate(
        &state,
        saved,
        temp.join("unrelated"),
        "development",
        |_| panic!()
    )
    .await
    .is_err());
    assert!(lock_or_recover(&state.setup_model_source).is_none());
}

#[tokio::test]
async fn chosen_older_partition_wins_over_current_and_is_found_from_base() {
    let temp = temp();
    let base = temp.join("moved");
    let (manifest, paths, saved) = fixture(&base);
    for version in ["0.3.7", "0.3.8"] {
        let older = paths
            .root
            .parent()
            .unwrap()
            .with_file_name(version)
            .join(std::env::consts::ARCH);
        fs::create_dir_all(older.parent().unwrap()).unwrap();
        fs::rename(&paths.root, &older).unwrap();
        fs::create_dir_all(&paths.model_dir).unwrap();
        for chosen in [&older, &base] {
            let choices = candidates(&saved, chosen, "development", &manifest).unwrap();
            let found = verified_candidate(choices, &manifest, &AppState::default())
                .await
                .unwrap();
            assert_eq!(found.paths.root, older);
        }
        fs::remove_dir_all(&paths.root).unwrap();
        fs::rename(older, &paths.root).unwrap();
    }
}

#[test]
fn a_working_registration_uses_ordinary_startup_even_with_only_one_file() {
    use crate::engine_recovery::missing_root;
    let dir = temp();
    let base = dir.join("saved");
    let (_, paths, saved) = fixture(&base);
    assert_eq!(missing_root(&saved), None);
    fs::remove_file(paths.executable).unwrap();
    assert_eq!(missing_root(&saved), None);
    fs::remove_file(paths.model).unwrap();
    assert_eq!(missing_root(&saved), Some(base));
}

#[cfg(windows)]
#[test]
fn a_junction_is_valid_for_a_saved_or_explicit_folder() {
    let dir = temp();
    let target = dir.join("target");
    let link = dir.join("junction");
    fs::create_dir_all(&target).unwrap();
    assert!(crate::windowless_command::std_command("cmd.exe")
        .args(["/D", "/C", "mklink", "/J"])
        .arg(&link)
        .arg(&target)
        .status()
        .unwrap()
        .success());
    let _remove = scopeguard::guard(&link, |path| fs::remove_dir(path).unwrap());
    let (manifest, _, saved) = fixture(&link);
    assert!(candidate(&saved, &link, "development", &manifest).is_ok());
    assert_eq!(crate::engine_recovery::missing_root(&saved), None);
}
