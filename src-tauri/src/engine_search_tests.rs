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

    async fn selection(&self) -> (Option<PathBuf>, Vec<PathBuf>) {
        let (volume, fixed) = self.drives();
        let places = crate::engine_recovery::search::Places {
            old: self.old.clone(),
            volume,
            fixed,
            default: self.dir.join("default"),
            cache: self.dir.join("app"),
            profile: "development",
        };
        let found = places.scan(&self.manifest).await.unwrap();
        if !self.old.starts_with(&self.dir) && found.base.is_none() {
            assert_eq!(
                found.missing_drive,
                crate::engine_recovery::search::letter(&self.old)
            );
        }
        found.roots()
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
