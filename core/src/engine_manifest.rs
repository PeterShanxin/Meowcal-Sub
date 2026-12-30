use serde::Deserialize;
use std::collections::HashSet;
use std::path::{Component, Path};
use thiserror::Error;

const SUPPORTED_SCHEMA_VERSION: u32 = 1;
const SHIPPED_MANIFEST: &str = include_str!("../config/engine-manifest.v1.json");

/// The runtime the 2026-08-09 Adreno evidence (issue #60) was measured on.
/// The KV-cache constraint and the hardware gate are scoped to this id so a
/// future runtime version inherits neither.
pub(crate) const ADRENO_B10155_RUNTIME_ID: &str = "llama-b10155-opencl-adreno-arm64";
pub(crate) const VULKAN_X64_B10155_RUNTIME_ID: &str = "llama-b10155-vulkan-x64";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineManifest {
    pub schema_version: u32,
    pub manifest_id: String,
    pub engine_version: String,
    /// Legacy schema name for the first desktop app version that shipped these
    /// artifacts. Core compatibility is enforced by the protocol handshake.
    pub minimum_app_version: String,
    pub authenticity: AuthenticityPolicy,
    pub model: ModelSpec,
    pub runtimes: Vec<RuntimeSpec>,
    pub requirements: SystemRequirements,
    pub launch: LaunchPolicy,
    pub rollback: RollbackPolicy,
    pub licenses: Vec<LicenseReference>,
    pub support_codes: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthenticityPolicy {
    /// `embeddedApplicationRelease` is retained as the v1 wire value. The
    /// manifest is now embedded in the versioned Core package.
    pub mode: String,
    pub remote_refresh: bool,
    pub policy: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub name: String,
    pub quantization: String,
    pub install_directory: String,
    pub artifact: DownloadArtifact,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadArtifact {
    pub file_name: String,
    pub url: String,
    #[serde(default)]
    pub fallback_url: Option<String>,
    pub size_bytes: u64,
    pub sha256: String,
    pub license_id: String,
}

/// Core embeds this archive. `scripts/core-runtime-bundle.ps1` assembles it from
/// the downloads in `core/config/runtime-sources.v1.json`, so it has no URL.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuntimeArchive {
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub license_ids: Vec<String>,
}

// Unknown fields are rejected so a typo'd key cannot silently drop a policy
// field (e.g. `launchArg` leaving launch_args empty). Compatible with the
// authenticity model: the manifest is embedded per Core release, so no older
// build ever parses a newer manifest.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuntimeSpec {
    pub id: String,
    pub architecture: Architecture,
    /// Descriptive label; the launcher keys off `gpu_layers`, so validation
    /// accepts only cpu/gpu/vulkan and requires cpu <=> 0 layers.
    pub acceleration: String,
    pub gpu_layers: u32,
    /// Extra llama-server arguments for this runtime only (aarch64 OpenCL
    /// keeps the KV cache on the CPU; x64 Vulkan needs none).
    #[serde(default)]
    pub launch_args: Vec<String>,
    pub install_directory: String,
    pub archive: RuntimeArchive,
    pub executable: InstalledExecutable,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledExecutable {
    pub relative_path: String,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, Hash)]
pub enum Architecture {
    #[serde(rename = "aarch64")]
    Aarch64,
    #[serde(rename = "x86_64")]
    X86_64,
}

impl Architecture {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Aarch64 => "aarch64",
            Self::X86_64 => "x86_64",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemRequirements {
    pub minimum_windows_build: u32,
    pub minimum_ram_bytes: u64,
    pub minimum_free_disk_bytes: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchPolicy {
    pub host: String,
    pub preferred_port: u16,
    pub port_policy: String,
    pub context_size: u32,
    pub extra_args: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackPolicy {
    pub retain_last_known_good: bool,
    pub minimum_engine_version: String,
    pub compatible_engine_versions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseReference {
    pub id: String,
    pub name: String,
    pub url: String,
    pub distribution_review: String,
}

#[derive(Debug, Clone, Error, PartialEq, Eq)]
pub enum ManifestError {
    #[error("ENGINE_MANIFEST_INVALID: {0}")]
    Invalid(String),
    #[error("ENGINE_UNSUPPORTED_ARCH: {0}")]
    UnsupportedArchitecture(String),
    #[error("ENGINE_ROLLBACK_REJECTED: {0}")]
    RollbackRejected(String),
}

impl EngineManifest {
    pub fn parse(json: &str) -> Result<Self, ManifestError> {
        let manifest: Self = serde_json::from_str(json)
            .map_err(|error| ManifestError::Invalid(error.to_string()))?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn shipped() -> Result<Self, ManifestError> {
        #[cfg(feature = "setup-drill")]
        if let Some(manifest) = crate::setup_drill::manifest() {
            return Ok(manifest);
        }
        Self::parse(SHIPPED_MANIFEST)
    }

    pub fn runtime_for(&self, architecture: Architecture) -> Result<&RuntimeSpec, ManifestError> {
        self.runtimes
            .iter()
            .find(|runtime| runtime.architecture == architecture)
            .ok_or_else(|| ManifestError::UnsupportedArchitecture(format!("{architecture:?}")))
    }

    pub fn runtime_for_current_arch(&self) -> Result<&RuntimeSpec, ManifestError> {
        self.runtime_for(current_architecture()?)
    }

    pub fn validate_transition(
        &self,
        current_version: &str,
        target_version: &str,
    ) -> Result<(), ManifestError> {
        let current = parse_version(current_version)?;
        let target = parse_version(target_version)?;
        if target >= current {
            return Ok(());
        }
        let minimum = parse_version(&self.rollback.minimum_engine_version)?;
        let allowed = self.rollback.retain_last_known_good
            && target >= minimum
            && self
                .rollback
                .compatible_engine_versions
                .iter()
                .any(|version| version == target_version);
        if allowed {
            Ok(())
        } else {
            Err(ManifestError::RollbackRejected(format!(
                "{current_version} -> {target_version}"
            )))
        }
    }

    fn validate(&self) -> Result<(), ManifestError> {
        if self.schema_version != SUPPORTED_SCHEMA_VERSION {
            return invalid(format!("unsupported schema {}", self.schema_version));
        }
        for value in [
            &self.manifest_id,
            &self.engine_version,
            &self.minimum_app_version,
            &self.model.id,
            &self.model.name,
            &self.model.quantization,
        ] {
            if value.trim().is_empty() {
                return invalid("required manifest identity is empty");
            }
        }
        parse_version(&self.engine_version)?;
        parse_version(&self.minimum_app_version)?;
        if self.authenticity.mode != "embeddedApplicationRelease"
            || self.authenticity.remote_refresh
            || self.authenticity.policy.trim().is_empty()
        {
            return invalid("unsigned remote manifest refresh is forbidden");
        }
        validate_relative_path(&self.model.install_directory)?;
        validate_artifact(&self.model.artifact)?;

        let mut architectures = HashSet::new();
        let mut runtime_ids = HashSet::new();
        for runtime in &self.runtimes {
            if !architectures.insert(runtime.architecture) {
                return invalid("duplicate runtime architecture");
            }
            if runtime.id.trim().is_empty() || !runtime_ids.insert(&runtime.id) {
                return invalid("duplicate or empty runtime id");
            }
            validate_relative_path(&runtime.install_directory)?;
            validate_relative_path(&runtime.archive.file_name)?;
            validate_size_hash(runtime.archive.size_bytes, &runtime.archive.sha256)?;
            validate_relative_path(&runtime.executable.relative_path)?;
            validate_size_hash(runtime.executable.size_bytes, &runtime.executable.sha256)?;
            crate::engine_launch::validate_runtime_launch_policy(runtime)
                .map_err(ManifestError::Invalid)?;
        }
        for required in [Architecture::Aarch64, Architecture::X86_64] {
            self.runtime_for(required)?;
        }
        // Windows 10 22H2 (build 19045) is the oldest supported release.
        if self.requirements.minimum_windows_build < 19_045
            || self.requirements.minimum_ram_bytes == 0
            || self.requirements.minimum_free_disk_bytes
                < self.model.artifact.size_bytes.saturating_mul(2)
        {
            return invalid("system requirements are incomplete");
        }
        if self.launch.host != "127.0.0.1"
            || self.launch.preferred_port == 0
            || self.launch.port_policy != "dynamicLoopback"
            || self.launch.context_size == 0
            || self
                .launch
                .extra_args
                .iter()
                .any(|arg| arg.trim().is_empty())
        {
            return invalid("launch policy is unsafe or incomplete");
        }
        // Shared extra args may not override launcher-owned flags either.
        // Exempt by design: `--parallel` is the shared slot policy these args
        // own, and `-t`/`--threads` is detected and honored by
        // `engine_launch::launch_args` as a deliberate pin - both visible
        // choices here, not silent overrides.
        if self
            .launch
            .extra_args
            .iter()
            .any(|argument| crate::engine_launch::shared_extra_arg_overrides_launcher(argument))
        {
            return invalid("launch policy overrides Core-owned launch configuration");
        }
        let license_ids: HashSet<_> = self.licenses.iter().map(|license| &license.id).collect();
        if !license_ids.contains(&self.model.artifact.license_id)
            || self.runtimes.iter().any(|runtime| {
                let ids = &runtime.archive.license_ids;
                ids.is_empty() || ids.iter().any(|id| !license_ids.contains(id))
            })
            || self.licenses.iter().any(|license| {
                license.name.trim().is_empty()
                    || !license.url.starts_with("https://")
                    || license.distribution_review.trim().is_empty()
            })
        {
            return invalid("artifact license reference is missing");
        }
        if !self.rollback.retain_last_known_good
            || !self
                .rollback
                .compatible_engine_versions
                .contains(&self.engine_version)
        {
            return invalid("last-known-good rollback policy is incomplete");
        }
        parse_version(&self.rollback.minimum_engine_version)?;
        if self.support_codes.is_empty()
            || self
                .support_codes
                .iter()
                .any(|code| !code.starts_with("ENGINE_"))
        {
            return invalid("support codes are incomplete");
        }
        Ok(())
    }
}

pub fn current_architecture() -> Result<Architecture, ManifestError> {
    match std::env::consts::ARCH {
        "aarch64" => Ok(Architecture::Aarch64),
        "x86_64" => Ok(Architecture::X86_64),
        other => Err(ManifestError::UnsupportedArchitecture(other.to_string())),
    }
}

fn validate_artifact(artifact: &DownloadArtifact) -> Result<(), ManifestError> {
    validate_relative_path(&artifact.file_name)?;
    if !artifact.url.starts_with("https://") || artifact.license_id.trim().is_empty() {
        return invalid("artifact URL or license is invalid");
    }
    if artifact
        .fallback_url
        .as_deref()
        .is_some_and(|url| !url.starts_with("https://") || url == artifact.url)
    {
        return invalid("artifact fallback must be a different HTTPS URL");
    }
    validate_size_hash(artifact.size_bytes, &artifact.sha256)
}

fn validate_size_hash(size: u64, hash: &str) -> Result<(), ManifestError> {
    if size == 0 || hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return invalid("artifact size or SHA-256 is invalid");
    }
    Ok(())
}

fn validate_relative_path(value: &str) -> Result<(), ManifestError> {
    let path = Path::new(value);
    if value.trim().is_empty()
        || path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return invalid("manifest path must be a safe relative path");
    }
    Ok(())
}

fn parse_version(value: &str) -> Result<[u64; 3], ManifestError> {
    let parts = value
        .split('.')
        .map(str::parse::<u64>)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| ManifestError::Invalid(format!("invalid version {value}")))?;
    if parts.len() != 3 {
        return invalid(format!("invalid version {value}"));
    }
    Ok([parts[0], parts[1], parts[2]])
}

fn invalid<T>(message: impl Into<String>) -> Result<T, ManifestError> {
    Err(ManifestError::Invalid(message.into()))
}

#[cfg(test)]
#[path = "engine_manifest_tests.rs"]
mod tests;
