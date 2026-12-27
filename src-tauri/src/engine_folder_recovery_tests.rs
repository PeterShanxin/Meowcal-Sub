use super::*;

#[tokio::test]
async fn startup_reuses_verified_legacy_cache_before_prompting() {
    let temp = temp();
    let old = temp.join("old");
    let cache = temp.join("cache");
    let (manifest, paths, saved) = fixture(&old);
    fs::create_dir(&cache).unwrap();
    fs::rename(&paths.root, cache.join("meowcal-sub")).unwrap();
    fs::remove_dir_all(&old).unwrap();
    let (_, sources) = disconnected(&saved, &temp, &manifest).await;
    assert!(
        sources.contains(&cache.join("meowcal-sub")),
        "the complete app cache was excluded"
    );
}

#[tokio::test]
async fn startup_reuses_verified_default_core_and_its_siblings() {
    let temp = temp();
    let old = temp.join("old");
    let base = temp.join("core");
    let (manifest, paths, saved) = fixture(&old);
    fs::rename(&old, &base).unwrap();
    let root = base.join(paths.root.strip_prefix(&old).unwrap());
    for client in ["sub1", "sub2"] {
        let target = storage::resolve_root(client, "development", Some(&base)).unwrap();
        if target != root {
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::rename(&root, &target).unwrap();
        }
        let (selected, _) = disconnected(&saved, &temp, &manifest).await;
        assert_eq!(
            selected,
            Some(base.clone()),
            "Core should use its default base for {client}"
        );
        if client == "sub2" {
            fs::write(
                target.join(paths.model.strip_prefix(&paths.root).unwrap()),
                b"other",
            )
            .unwrap();
            assert_eq!(disconnected(&saved, &temp, &manifest).await.0, None);
        }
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
async fn setup_does_not_count_a_model_that_disappeared_after_review() {
    let temp = temp();
    let base = temp.join("cache");
    let (manifest, paths, saved) = fixture(&base);
    let state = AppState::default();
    fs::remove_file(&paths.executable).unwrap();
    let found = candidate(&saved, &base, "development", &manifest).unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_RUNTIME"
    );
    assert_eq!(setup_model(&state, &manifest).await, Some(paths.root));
    fs::remove_file(&paths.model).unwrap();
    assert!(
        setup_model(&state, &manifest).await.is_none(),
        "Setup still offers the vanished model"
    );
}

#[tokio::test]
async fn setup_rejects_an_equal_size_replacement_before_install() {
    let temp = temp();
    let base = temp.join("cache");
    let (manifest, paths, saved) = fixture(&base);
    let state = AppState::default();
    fs::remove_file(&paths.executable).unwrap();
    let found = candidate(&saved, &base, "development", &manifest).unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_RUNTIME"
    );
    fs::write(&paths.model, b"other").unwrap();
    assert!(
        setup_model(&state, &manifest).await.is_none(),
        "Setup still offers corrupted bytes"
    );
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
    let older = paths
        .root
        .parent()
        .unwrap()
        .with_file_name("0.3.8")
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
}

#[tokio::test]
async fn an_incomplete_current_partition_does_not_mask_a_compatible_copy() {
    let temp = temp();
    let base = temp.join("moved");
    let (manifest, paths, saved) = fixture(&base);
    let older = paths
        .root
        .parent()
        .unwrap()
        .with_file_name("0.3.7")
        .join(std::env::consts::ARCH);
    fs::create_dir_all(older.parent().unwrap()).unwrap();
    fs::rename(&paths.root, &older).unwrap();
    fs::create_dir_all(&paths.model_dir).unwrap();
    let choices = candidates(&saved, &base, "development", &manifest).unwrap();
    let found = verified_candidate(choices, &manifest, &AppState::default())
        .await
        .unwrap();
    assert_eq!(found.paths.root, older);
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
