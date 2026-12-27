use super::*;

struct Scene {
    dir: PathBuf,
    old: PathBuf,
    manifest: EngineManifest,
    saved: LocalEngineConfig,
    paths: HyMtInstallPaths,
    subst_mask: u32,
}

impl Scene {
    fn new(dir: &Path) -> Self {
        let old = dir.join("first/box/cache");
        let (manifest, paths, saved) = fixture(&old);
        Self {
            dir: dir.into(),
            old,
            manifest,
            saved,
            paths,
            subst_mask: 0,
        }
    }

    fn moved(&self, name: &str) -> PathBuf {
        let base = self.dir.join(name);
        let root = base.join(self.paths.root.strip_prefix(&self.old).unwrap());
        fs::create_dir_all(root.parent().unwrap()).unwrap();
        fs::rename(&self.paths.root, &root).unwrap();
        root
    }

    fn places(&self) -> crate::engine_recovery::search::Places {
        let (volume, fixed) = self.drives();
        crate::engine_recovery::search::Places {
            old: self.old.clone(),
            volume,
            fixed,
            default: self.dir.join("default"),
            cache: self.dir.join("app"),
            profile: "development",
        }
    }

    async fn selection(&self) -> (Option<PathBuf>, Vec<PathBuf>) {
        let found = self.places().scan(&self.manifest).await.unwrap();
        if !self.old.starts_with(&self.dir) && found.complete.is_empty() {
            assert_eq!(
                found.missing_drive,
                crate::engine_recovery::search::letter(&self.old)
            );
        }
        found
            .complete
            .first()
            .cloned()
            .unwrap_or_else(|| (None, found.roots().1))
    }

    fn drives(&self) -> (PathBuf, Vec<PathBuf>) {
        if self.old.starts_with(&self.dir) {
            let first = self.dir.join("first");
            let mut fixed = vec![
                self.dir.join("second"),
                self.dir.join("default"),
                self.dir.join("app"),
            ];
            if first.is_dir() {
                fixed.push(first.clone());
            }
            return (first, fixed);
        }
        use crate::engine_recovery::search::{connected, fixed_drives};
        let volume = self.old.ancestors().last().unwrap().to_owned();
        (volume, fixed_drives(connected() & self.subst_mask))
    }
}

#[tokio::test]
async fn checks_the_old_parent_itself() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("first/box");
    assert_eq!(scene.selection().await.0, Some(dir.join("first/box")));
}

#[tokio::test]
async fn checks_direct_children_and_skips_a_bad_hash_before_the_good_copy() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let (_, bad, _) = fixture(&dir.join("first/box/a"));
    fs::write(bad.model, b"other").unwrap();
    scene.moved("first/box/b");
    assert_eq!(scene.selection().await.0, Some(dir.join("first/box/b")));
}

#[tokio::test]
async fn same_relative_path_wins_over_same_name_on_another_fixed_drive() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("second/box/cache");
    fixture(&dir.join("second/cache"));
    assert_eq!(
        scene.selection().await.0,
        Some(dir.join("second/box/cache"))
    );
}

#[tokio::test]
async fn checks_same_name_at_fixed_drive_root() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("second/cache");
    assert_eq!(scene.selection().await.0, Some(dir.join("second/cache")));
}

#[tokio::test]
async fn default_core_is_checked_even_if_the_old_drive_still_exists() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("default");
    assert_eq!(scene.selection().await.0, Some(dir.join("default")));
}

#[tokio::test]
async fn skips_grandchildren_unrelated_paths_and_non_fixed_drives() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("first/box/deeper/unrelated");
    for name in [
        "second/unrelated",
        "second/elsewhere/cache",
        "network/box/cache",
        "removable/cache",
    ] {
        fixture(&dir.join(name));
    }
    assert_eq!(
        scene.selection().await,
        (None, vec![]),
        "no unverified root should be handed to Core"
    );
}

#[tokio::test]
async fn damaged_model_leaves_only_the_verified_archive_for_repair() {
    let dir = temp();
    let scene = Scene::new(&dir);
    fs::write(&scene.paths.model, b"other").unwrap();
    let source = scene.moved("second/cache");
    assert_eq!(scene.selection().await, (None, vec![source]));
}

#[tokio::test]
async fn damaged_archive_leaves_only_the_verified_model_for_repair() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let archive = &scene.paths.runtime_archive;
    fs::write(archive, vec![0; archive.metadata().unwrap().len() as usize]).unwrap();
    let source = scene.moved("second/cache");
    assert_eq!(scene.selection().await, (None, vec![source]));
}

#[tokio::test]
async fn disconnected_and_returned_volume() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let offline = dir.join("offline");
    fs::rename(dir.join("first"), &offline).unwrap();
    assert_eq!(scene.selection().await, (None, vec![]));
    fs::rename(&offline, dir.join("first")).unwrap();
    assert_eq!(scene.selection().await.0, Some(scene.old.clone()));
    fs::rename(dir.join("first"), &offline).unwrap();
    fs::rename(&offline, dir.join("second")).unwrap();
    assert_eq!(
        scene.selection().await.0,
        Some(dir.join("second/box/cache"))
    );
}

#[tokio::test]
async fn drive_removed_during_verification_does_not_become_a_source() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let root = scene.moved("first/box/moved");
    let found = candidates(
        &scene.saved,
        &dir.join("first/box/moved"),
        "development",
        &scene.manifest,
    )
    .unwrap();
    fs::remove_dir_all(root).unwrap();
    assert!(
        verified_candidate(found, &scene.manifest, &AppState::default())
            .await
            .is_err()
    );
    assert_eq!(scene.selection().await, (None, vec![]));
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "temporarily maps a disposable directory to two unused drive letters"]
async fn subst_reconnect_and_changed_letter() {
    use crate::windowless_command::std_command;
    use windows::Win32::Storage::FileSystem::GetLogicalDrives;
    let dir = temp();
    let backing = dir.join("disk");
    fs::create_dir_all(&backing).unwrap();
    let mask = unsafe { GetLogicalDrives() };
    assert_ne!(mask, 0);
    let mut letters = (b'K'..=b'Z')
        .rev()
        .filter(|c| mask & (1 << (c - b'A')) == 0)
        .map(|c| format!("{}:", c as char));
    let first = letters.next().unwrap();
    let second = letters.next().unwrap();
    let map = |letter: &str| {
        let mut cmd = std_command("subst.exe");
        assert!(cmd.arg(letter).arg(&backing).status().unwrap().success());
        scopeguard::guard(letter.to_owned(), |name| {
            assert!(std_command("subst.exe")
                .args([&name, "/D"])
                .status()
                .unwrap()
                .success());
        })
    };
    let drive = map(&first);
    let old = PathBuf::from(format!(r"{first}\box\cache"));
    let (manifest, paths, saved) = fixture(&old);
    let scene = Scene {
        dir: dir.clone(),
        old: old.clone(),
        manifest,
        paths,
        saved,
        subst_mask: (1 << (first.as_bytes()[0] - b'A')) | (1 << (second.as_bytes()[0] - b'A')),
    };
    drop(drive);
    assert!(folder_missing(&scene.saved));
    assert_eq!(scene.selection().await, (None, vec![]));
    let drive = map(&first);
    assert_eq!(scene.selection().await.0, Some(old));
    drop(drive);
    let _drive = map(&second);
    assert_eq!(
        scene.selection().await.0,
        Some(PathBuf::from(format!(r"{second}\box\cache")))
    );
    println!("Disconnected {first}, restored it, then found the same files on {second}");
}

#[cfg(windows)]
#[test]
fn excludes_redirected_shares_before_opening_a_drive() {
    use crate::engine_recovery::search::local_device;
    for name in [
        r"\Device\Mup\share",
        r"\Device\LanmanRedirector\share",
        r"\??\UNC\server\share",
    ] {
        assert!(!local_device(name), "{name}");
    }
}

#[tokio::test]
async fn a_chosen_partial_folder_also_reduces_the_runtime_download() {
    use crate::engine_recovery::{home::include_choice, search::Found};
    let dir = temp();
    let base = dir.join("manually-chosen");
    let (manifest, paths, saved) = fixture(&base);
    fs::remove_file(&paths.model).unwrap();
    let state = AppState::default();
    let chosen = candidate(&saved, &base, "development", &manifest).unwrap();
    assert_eq!(
        verify(&chosen, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_MODEL"
    );
    let mut found = Found::default();
    include_choice(&mut found, &state, &manifest).await;
    assert_eq!(found.archive.as_ref(), Some(&paths.root));
    assert!(found.model.is_none());
    fs::remove_file(&paths.runtime_archive).unwrap();
    let mut changed = Found::default();
    include_choice(&mut changed, &state, &manifest).await;
    assert!(changed.archive.is_none());
}

#[tokio::test]
async fn keeps_a_second_verified_destination_if_the_first_cannot_start() {
    let dir = temp();
    let scene = Scene::new(&dir);
    scene.moved("first/box/a");
    fixture(&dir.join("first/box/b"));
    let found = scene.places().scan(&scene.manifest).await.unwrap();
    let bases: Vec<_> = found.complete.into_iter().filter_map(|r| r.0).collect();
    assert_eq!(bases, [dir.join("first/box/a"), dir.join("first/box/b")]);
}

#[tokio::test]
async fn no_write_probe_or_lock_creation_in_discovered_partitions() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let root = scene.moved("second/cache");
    let before = root.metadata().unwrap().modified().unwrap();
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(scene.selection().await.0.is_some());
    assert_eq!(before, root.metadata().unwrap().modified().unwrap());
    assert!(!root.join("assets.lock").exists());
}

#[tokio::test]
async fn an_exclusively_locked_sibling_is_not_an_unlocked_legacy_source() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let base = dir.join("second/cache");
    let root = scene.moved("second/cache");
    let other = storage::resolve_root("sub2", "development", Some(&base)).unwrap();
    fs::create_dir_all(other.parent().unwrap()).unwrap();
    fs::rename(root, &other).unwrap();
    let exclusive = storage::Lease::acquire(&other, true, Duration::ZERO)
        .await
        .unwrap();
    assert_eq!(scene.selection().await, (None, vec![]));
    drop(exclusive);
    assert_eq!(scene.selection().await, (Some(base), vec![]));
}

#[cfg(windows)]
#[test]
fn drive_root_has_a_relative_path_even_without_a_folder_name() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let mut places = scene.places();
    places.old = PathBuf::from(r"Z:\");
    places.volume = places.old.clone();
    places.fixed = vec![dir.join("second")];
    assert!(places.bases().contains(&dir.join("second")));
}

#[tokio::test]
async fn repair_uses_the_saved_writable_destination_without_a_complete_copy() {
    let dir = temp();
    let scene = Scene::new(&dir);
    fs::remove_dir_all(&scene.old).unwrap();
    let found = scene.places().scan(&scene.manifest).await.unwrap();
    assert_eq!(found.roots().0, Some(scene.old));
}

#[tokio::test]
async fn remembered_sources_are_skipped_while_another_client_is_writing() {
    let dir = temp();
    let scene = Scene::new(&dir);
    let state = AppState::default();
    let root = &scene.paths.root;
    *lock_or_recover(&state.setup_model_source) = Some(root.clone());
    *lock_or_recover(&state.recovery.chosen_archive) = Some(root.clone());
    let _exclusive = storage::Lease::acquire(root, true, Duration::ZERO)
        .await
        .unwrap();
    assert_eq!(setup_model(&state, &scene.manifest).await, None);
    assert_eq!(chosen_archive(&state, &scene.manifest).await, None);
}

#[tokio::test]
async fn repair_falls_back_if_the_current_partition_cannot_be_created() {
    let dir = temp();
    let scene = Scene::new(&dir);
    fs::remove_dir_all(&scene.paths.root).unwrap();
    fs::write(&scene.paths.root, b"blocked").unwrap();
    let places = scene.places();
    let default = places.default.clone();
    assert_eq!(
        places.scan(&scene.manifest).await.unwrap().roots().0,
        Some(default)
    );
}
