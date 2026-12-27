use super::*;

#[test]
fn startup_reuses_verified_legacy_cache_before_prompting() {
    let temp = temp();
    let old = temp.join("old");
    let cache = temp.join("cache");
    let (manifest, paths, saved) = fixture(&old);
    fs::create_dir(&cache).unwrap();
    fs::rename(&paths.root, cache.join("meowcal-sub")).unwrap();
    fs::remove_dir_all(&old).unwrap();
    let (_, sources) = disconnected(&saved, &temp, &manifest);
    assert!(
        sources.contains(&cache),
        "the complete app cache was excluded"
    );
}

#[test]
fn startup_reuses_verified_default_core_and_its_siblings() {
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
        let (selected, _) = disconnected(&saved, &temp, &manifest);
        assert_eq!(
            selected, None,
            "Core should use its default base for {client}"
        );
        if client == "sub2" {
            fs::write(
                target.join(paths.model.strip_prefix(&paths.root).unwrap()),
                b"other",
            )
            .unwrap();
            assert_eq!(disconnected(&saved, &temp, &manifest).0, Some(old.clone()));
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
