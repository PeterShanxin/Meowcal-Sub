use crate::engine_manifest::SystemRequirements;
use std::path::Path;

#[derive(Debug, Clone, Copy)]
struct SystemSnapshot {
    windows_build: u32,
    capacity_ram_bytes: u64,
    free_disk_bytes: u64,
}

pub async fn run(
    install_root: &Path,
    requirements: &SystemRequirements,
    free_disk_needed: u64,
) -> Result<(), String> {
    if !install_root.is_absolute() {
        return Err("ENGINE_INCOMPATIBLE: install path must be absolute".to_string());
    }
    #[cfg(windows)]
    if install_root.to_string_lossy().starts_with(r"\\") {
        return Err("ENGINE_INCOMPATIBLE: network storage is not supported".to_string());
    }

    tokio::fs::create_dir_all(install_root)
        .await
        .map_err(|error| format!("ENGINE_PREFLIGHT_PATH: {error}"))?;
    let install_root = install_root.to_path_buf();
    let snapshot = tokio::task::spawn_blocking(move || snapshot(&install_root))
        .await
        .map_err(|error| format!("ENGINE_PREFLIGHT_TASK: {error}"))??;
    validate(snapshot, requirements, free_disk_needed)
}

fn validate(
    snapshot: SystemSnapshot,
    requirements: &SystemRequirements,
    free_disk_needed: u64,
) -> Result<(), String> {
    if snapshot.windows_build < requirements.minimum_windows_build {
        return Err(format!(
            "ENGINE_INCOMPATIBLE: Windows build {} or newer is required (found {})",
            requirements.minimum_windows_build, snapshot.windows_build
        ));
    }
    if snapshot.capacity_ram_bytes < requirements.minimum_ram_bytes {
        return Err(format!(
            "ENGINE_INCOMPATIBLE: at least {} GB RAM is required",
            requirements.minimum_ram_bytes / 1024 / 1024 / 1024
        ));
    }
    if snapshot.free_disk_bytes < free_disk_needed {
        return Err(format!(
            "ENGINE_DISK_SPACE: at least {:.1} GB free is required",
            free_disk_needed as f64 / 1024.0 / 1024.0 / 1024.0
        ));
    }
    Ok(())
}

#[cfg(any(windows, test))]
fn ram_capacity_bytes(
    installed_kib: Option<u64>,
    os_visible_bytes: impl FnOnce() -> Result<u64, String>,
) -> Result<u64, String> {
    match installed_kib
        .filter(|&kib| kib != 0)
        .and_then(|kib| kib.checked_mul(1024))
    {
        Some(bytes) => Ok(bytes),
        // Some guests do not expose valid SMBIOS memory data. Preserve the
        // previous, conservative check instead of bypassing the minimum.
        None => os_visible_bytes(),
    }
}

#[cfg(windows)]
fn snapshot(path: &Path) -> Result<SystemSnapshot, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::Win32::System::SystemInformation::{
        GetPhysicallyInstalledSystemMemory, GlobalMemoryStatusEx, MEMORYSTATUSEX,
    };

    let wide_path: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_disk_bytes = 0u64;
    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide_path.as_ptr()),
            Some(&mut free_disk_bytes),
            None,
            None,
        )
        .map_err(|error| format!("ENGINE_DISK_SPACE: {error}"))?;
    }

    // Hardware reservations can make an 8 GiB machine appear smaller to Windows.
    let mut installed_kib = 0;
    let installed_kib = unsafe { GetPhysicallyInstalledSystemMemory(&mut installed_kib) }
        .ok()
        .map(|()| installed_kib);
    let capacity_ram_bytes = ram_capacity_bytes(installed_kib, || {
        let mut memory = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..MEMORYSTATUSEX::default()
        };
        unsafe {
            GlobalMemoryStatusEx(&mut memory)
                .map_err(|error| format!("ENGINE_INCOMPATIBLE: memory query failed: {error}"))?;
        }
        Ok(memory.ullTotalPhys)
    })?;

    Ok(SystemSnapshot {
        windows_build: windows_version::OsVersion::current().build,
        capacity_ram_bytes,
        free_disk_bytes,
    })
}

#[cfg(all(not(windows), feature = "setup-drill"))]
fn snapshot(path: &Path) -> Result<SystemSnapshot, String> {
    Ok(SystemSnapshot {
        windows_build: u32::MAX,
        capacity_ram_bytes: u64::MAX,
        free_disk_bytes: fs2::available_space(path)
            .map_err(|error| format!("ENGINE_DISK_SPACE: {error}"))?,
    })
}

#[cfg(all(not(windows), not(feature = "setup-drill")))]
fn snapshot(_path: &Path) -> Result<SystemSnapshot, String> {
    Err("ENGINE_INCOMPATIBLE: Windows is required".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn requirements() -> SystemRequirements {
        crate::engine_manifest::EngineManifest::shipped()
            .unwrap()
            .requirements
    }

    #[test]
    fn rejects_unsupported_windows_ram_and_disk() {
        let requirements = requirements();
        let base = SystemSnapshot {
            windows_build: 19_045,
            capacity_ram_bytes: requirements.minimum_ram_bytes,
            free_disk_bytes: requirements.minimum_free_disk_bytes,
        };
        assert!(validate(
            SystemSnapshot {
                windows_build: 19_044,
                ..base
            },
            &requirements,
            requirements.minimum_free_disk_bytes
        )
        .unwrap_err()
        .starts_with("ENGINE_INCOMPATIBLE"));
        assert!(validate(
            SystemSnapshot {
                capacity_ram_bytes: requirements.minimum_ram_bytes - 1,
                ..base
            },
            &requirements,
            requirements.minimum_free_disk_bytes
        )
        .is_err());
        assert!(validate(
            SystemSnapshot {
                free_disk_bytes: requirements.minimum_free_disk_bytes - 1,
                ..base
            },
            &requirements,
            requirements.minimum_free_disk_bytes
        )
        .unwrap_err()
        .starts_with("ENGINE_DISK_SPACE"));
    }

    #[test]
    fn accepts_eight_gib_installed_even_when_windows_sees_less() {
        let requirements = requirements();
        let os_visible_bytes = requirements.minimum_ram_bytes - 256 * 1024 * 1024;
        let capacity_ram_bytes =
            ram_capacity_bytes(Some(8 * 1024 * 1024), || Ok(os_visible_bytes)).unwrap();
        assert!(validate(
            SystemSnapshot {
                windows_build: requirements.minimum_windows_build,
                capacity_ram_bytes,
                free_disk_bytes: requirements.minimum_free_disk_bytes,
            },
            &requirements,
            requirements.minimum_free_disk_bytes,
        )
        .is_ok());
    }

    #[test]
    fn still_rejects_six_gib_with_or_without_installed_memory_data() {
        let requirements = requirements();
        let six_gib_bytes = 6 * 1024 * 1024 * 1024;
        for installed_kib in [Some(6 * 1024 * 1024), None, Some(0), Some(u64::MAX)] {
            let capacity_ram_bytes =
                ram_capacity_bytes(installed_kib, || Ok(six_gib_bytes)).unwrap();
            assert!(validate(
                SystemSnapshot {
                    windows_build: requirements.minimum_windows_build,
                    capacity_ram_bytes,
                    free_disk_bytes: requirements.minimum_free_disk_bytes,
                },
                &requirements,
                requirements.minimum_free_disk_bytes,
            )
            .unwrap_err()
            .starts_with("ENGINE_INCOMPATIBLE: at least 8 GB RAM"));
        }
    }

    #[test]
    fn falls_back_to_visible_memory_or_preserves_its_error() {
        let eight_gib_bytes = requirements().minimum_ram_bytes;
        assert_eq!(
            ram_capacity_bytes(None, || Ok(eight_gib_bytes)),
            Ok(eight_gib_bytes)
        );
        assert_eq!(
            ram_capacity_bytes(None, || Err(
                "ENGINE_INCOMPATIBLE: memory query failed".into()
            )),
            Err("ENGINE_INCOMPATIBLE: memory query failed".into())
        );
    }

    #[test]
    fn adoption_does_not_require_install_headroom() {
        let requirements = requirements();
        assert!(validate(
            SystemSnapshot {
                windows_build: 19_045,
                capacity_ram_bytes: requirements.minimum_ram_bytes,
                free_disk_bytes: 0,
            },
            &requirements,
            0
        )
        .is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn snapshot_reports_the_build_that_cmd_ver_reports() -> Result<(), String> {
        // `ver` prints "Microsoft Windows [<label> 10.0.<build>.<revision>]",
        // with the label localized, so only the bracketed number is read.
        let output = std::process::Command::new("cmd")
            .args(["/d", "/c", "ver"])
            .output()
            .map_err(|error| format!("could not run ver: {error}"))?;
        let text = String::from_utf8_lossy(&output.stdout);
        let expected = text
            .split(['[', ']'])
            .nth(1)
            .and_then(|bracket| bracket.split_whitespace().last())
            .and_then(|version| version.split('.').nth(2))
            .and_then(|build| build.parse::<u32>().ok())
            .ok_or_else(|| format!("unexpected ver output: {text}"))?;

        let snapshot = snapshot(&std::env::temp_dir())?;

        assert_eq!(snapshot.windows_build, expected);
        Ok(())
    }
}
