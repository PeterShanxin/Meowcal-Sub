//! Enumerating and installing the Windows OCR language packs.
//!
//! Installing one needs elevation, so the tag reaches an elevated PowerShell
//! command line. It is mapped through a fixed allowlist rather than escaped:
//! an unknown tag is refused, never quoted and passed on.

use tauri::async_runtime;
use tracing::{info, warn};

use crate::ocr::CoreOcr;
use crate::ui_language::Locale;

/// List OCR language packs installed on this system.
/// Returns BCP-47 tags (e.g. ["en-US", "zh-CN"]).
pub async fn available() -> Vec<String> {
    info!("Getting available OCR languages...");
    let result = async_runtime::spawn_blocking(CoreOcr::available_languages).await;
    match result {
        Ok(Ok(langs)) => {
            info!("Found {} OCR language(s): {:?}", langs.len(), langs);
            langs
        }
        Ok(Err(e)) => {
            warn!("Failed to enumerate OCR languages: {}", e);
            Vec::new()
        }
        Err(e) => {
            warn!("OCR language enumeration task failed: {}", e);
            Vec::new()
        }
    }
}

/// Map a BCP-47 tag to the Windows capability tag used by `Get-WindowsCapability`.
///
/// Strict allowlist: only accept known BCP-47 tags to prevent command injection
/// in the elevated PowerShell context.
pub fn capability_tag(language_tag: &str) -> Result<&'static str, String> {
    match language_tag {
        "en-US" => Ok("en-US"),
        "zh-TW" => Ok("zh-Hant"),
        "zh-CN" => Ok("zh-Hans"),
        "ja-JP" => Ok("ja"),
        "ko-KR" => Ok("ko"),
        "es-ES" => Ok("es"),
        "fr-FR" => Ok("fr"),
        "de-DE" => Ok("de"),
        _ => Err(format!(
            "Unsupported language tag: '{}'. Only known languages can be installed.",
            language_tag
        )),
    }
}

/// How an install attempt ended, as far as Windows reports it. Whether the
/// recognizer is usable is checked separately, by enumerating languages again.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum InstallOutcome {
    /// Windows reports the capability installed.
    Completed,
    /// Windows installed the capability but needs a restart to finish.
    RestartRequired,
    /// A servicing restart was already pending, so no install was started:
    /// Features on Demand then tend to fail with 0x800F081F.
    RestartPending,
    /// The UAC prompt was declined or the installer window was closed.
    Cancelled,
    /// `code` is the HRESULT Windows returned, when there is one.
    Failed { code: Option<String> },
}

// Exit codes shared by the installer scripts and `outcome`.
const RESTART_REQUIRED: i32 = 3010;
const RESTART_PENDING: i32 = 3011;
const NOT_OFFERED: i32 = 2;
const ERROR_CANCELLED: i32 = 1223;
/// STATUS_CONTROL_C_EXIT: the console window was closed while it ran.
const WINDOW_CLOSED: i32 = 0xC000_013A_u32 as i32;

pub fn outcome(exit_code: Option<i32>) -> InstallOutcome {
    match exit_code {
        Some(0) => InstallOutcome::Completed,
        Some(RESTART_REQUIRED) => InstallOutcome::RestartRequired,
        Some(RESTART_PENDING) => InstallOutcome::RestartPending,
        Some(ERROR_CANCELLED | WINDOW_CLOSED) => InstallOutcome::Cancelled,
        // An HRESULT failure has the severity bit set; small codes are the script's own.
        Some(code) if code < 0 => InstallOutcome::Failed {
            code: Some(format!("0x{:08X}", code as u32)),
        },
        Some(_) | None => InstallOutcome::Failed { code: None },
    }
}

/// Install an OCR language pack via an elevated PowerShell window.
/// Triggers a UAC prompt — the user must approve the elevation.
pub async fn install(language_tag: String, locale: Locale) -> Result<InstallOutcome, String> {
    let capability_tag = capability_tag(&language_tag)?.to_string();

    info!(
        "Installing OCR language pack: {} (capability tag: {})",
        language_tag, capability_tag
    );

    async_runtime::spawn_blocking(move || {
        let mut cmd = crate::windowless_command::std_command("powershell");
        cmd.args([
            "-NoProfile",
            "-Command",
            &launcher_script(&installation_script(&capability_tag, locale)),
        ]);
        let output = cmd
            .output()
            .map_err(|e| format!("Failed to launch installer: {}", e))?;
        let result = outcome(output.status.code());
        let stderr = String::from_utf8_lossy(&output.stderr);
        if result == InstallOutcome::Completed {
            info!("OCR language pack install completed for: {}", language_tag);
        } else {
            warn!(
                "OCR language pack install for {} ended with {:?} (exit code {:?}) {}",
                language_tag,
                result,
                output.status.code(),
                stderr.trim()
            );
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs unelevated. It refuses to start while servicing waits for a restart and
/// passes the elevated script's exit code through.
fn launcher_script(installer: &str) -> String {
    let encoded = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        installer
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<u8>>(),
    );
    format!(
        "if (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending') {{ exit {RESTART_PENDING} }}; \
         try {{ \
             $p = Start-Process powershell -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile -EncodedCommand {encoded}'; \
             exit $p.ExitCode \
         }} catch {{ [Console]::Error.WriteLine($_); exit {ERROR_CANCELLED} }}"
    )
}

fn installation_script(capability_tag: &str, locale: Locale) -> String {
    let installing = locale.text("Installing OCR language pack", "正在安装 OCR 语言包");
    let complete = locale.text(
        "OCR language pack installed successfully.",
        "OCR 语言包安装成功。",
    );
    let restart = locale.text(
        "Restart Windows to finish installing the language pack.",
        "重启 Windows 后语言包才会安装完成。",
    );
    let unavailable = locale.text(
        "Windows does not offer this language pack.",
        "Windows 没有提供此语言包。",
    );
    let failed = locale.text("Language pack installation failed", "语言包安装失败");
    format!(
        "$ErrorActionPreference = 'Stop'; \
         Write-Host '{installing}: {capability_tag}...' -ForegroundColor Cyan; \
         Write-Host ''; \
         try {{ \
             $caps = @(Get-WindowsCapability -Online | Where-Object {{ $_.Name -Like 'Language.OCR*{capability_tag}*' }}); \
             if ($caps.Count -eq 0) {{ Write-Host '{unavailable}' -ForegroundColor Yellow; Start-Sleep -Seconds 5; exit {NOT_OFFERED} }}; \
             $restart = $false; \
             foreach ($cap in $caps | Where-Object {{ $_.State -ne 'Installed' }}) {{ \
                 if (($cap | Add-WindowsCapability -Online).RestartNeeded) {{ $restart = $true }} \
             }}; \
             foreach ($cap in $caps) {{ \
                 if ((Get-WindowsCapability -Online -Name $cap.Name).State -ne 'Installed') {{ $restart = $true }} \
             }}; \
             Write-Host ''; \
             if ($restart) {{ Write-Host '{restart}' -ForegroundColor Yellow; Start-Sleep -Seconds 5; exit {RESTART_REQUIRED} }}; \
             Write-Host '{complete}' -ForegroundColor Green; \
             Start-Sleep -Seconds 3; \
             exit 0 \
         }} catch {{ \
             Write-Host ''; \
             Write-Host ('{failed}: ' + $_) -ForegroundColor Red; \
             Start-Sleep -Seconds 10; \
             exit $_.Exception.HResult \
         }}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installation_copy_follows_ui_language_without_translating_capability_names() {
        let english = installation_script("zh-Hans", Locale::English);
        let chinese = installation_script("zh-Hans", Locale::SimplifiedChinese);
        assert!(english.contains("Installing OCR language pack"));
        assert!(chinese.contains("正在安装 OCR 语言包"));
        assert!(chinese.contains("OCR 语言包安装成功。"));
        for script in [english, chinese] {
            assert!(script.contains("Language.OCR*zh-Hans*"));
            assert!(script.contains("Add-WindowsCapability -Online"));
        }
    }

    #[test]
    fn the_launcher_refuses_to_start_while_a_restart_is_pending_and_passes_the_exit_code_on() {
        let launcher = launcher_script("Write-Host 'x'");
        assert!(launcher.starts_with(
            "if (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending') { exit 3011 }"
        ));
        assert!(launcher.contains("-Verb RunAs -Wait -PassThru"));
        assert!(launcher.contains("exit $p.ExitCode"));
        // The elevated script travels encoded, so no quoting reaches the command line.
        assert!(launcher.contains("-EncodedCommand VwByAGkAdABlAC0ASABvAHMAdAAgACcAeAAnAA=="));
    }

    #[test]
    fn maps_installer_exit_codes_to_outcomes() {
        assert_eq!(outcome(Some(0)), InstallOutcome::Completed);
        assert_eq!(outcome(Some(3010)), InstallOutcome::RestartRequired);
        assert_eq!(outcome(Some(3011)), InstallOutcome::RestartPending);
        assert_eq!(outcome(Some(1223)), InstallOutcome::Cancelled);
        assert_eq!(
            outcome(Some(0xC000_013A_u32 as i32)),
            InstallOutcome::Cancelled
        );
        assert_eq!(
            outcome(Some(0x800F_081F_u32 as i32)),
            InstallOutcome::Failed {
                code: Some("0x800F081F".into())
            }
        );
        assert_eq!(outcome(Some(2)), InstallOutcome::Failed { code: None });
        assert_eq!(outcome(None), InstallOutcome::Failed { code: None });
    }

    #[test]
    fn outcomes_serialize_as_tagged_objects() {
        assert_eq!(
            serde_json::to_value(InstallOutcome::Failed {
                code: Some("0x800F081F".into())
            })
            .unwrap(),
            serde_json::json!({"status": "failed", "code": "0x800F081F"})
        );
        assert_eq!(
            serde_json::to_value(InstallOutcome::RestartRequired).unwrap(),
            serde_json::json!({"status": "restartRequired"})
        );
    }

    #[test]
    fn maps_every_offered_language_to_its_capability_tag() {
        assert_eq!(capability_tag("en-US"), Ok("en-US"));
        assert_eq!(capability_tag("zh-TW"), Ok("zh-Hant"));
        assert_eq!(capability_tag("zh-CN"), Ok("zh-Hans"));
        assert_eq!(capability_tag("ja-JP"), Ok("ja"));
        assert_eq!(capability_tag("ko-KR"), Ok("ko"));
        assert_eq!(capability_tag("es-ES"), Ok("es"));
        assert_eq!(capability_tag("fr-FR"), Ok("fr"));
        assert_eq!(capability_tag("de-DE"), Ok("de"));
    }

    #[test]
    fn refuses_a_tag_that_is_not_on_the_allowlist() {
        assert_eq!(
            capability_tag("en-GB"),
            Err(
                "Unsupported language tag: 'en-GB'. Only known languages can be installed."
                    .to_string()
            )
        );
    }

    /// The tag is interpolated into an elevated command line, so anything that
    /// could close a quote or chain a statement has to be refused outright
    /// rather than escaped.
    #[test]
    fn refuses_injection_shaped_tags_instead_of_escaping_them() {
        for hostile in [
            "en-US'; Start-Process calc; '",
            "en-US*",
            "'",
            "",
            "en-us",
            " en-US ",
        ] {
            assert!(
                capability_tag(hostile).is_err(),
                "expected {hostile:?} to be refused"
            );
        }
    }
}
