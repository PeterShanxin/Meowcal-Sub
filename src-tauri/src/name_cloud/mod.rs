//! Optional cloud name detection with the user's own API key.
//!
//! The local rules always run. When the user turns this on and saves a key,
//! batches of new subtitle lines also go to an OpenAI-compatible endpoint of
//! their choice, which lists the names it sees. Each name is checked against
//! the lines that were sent before it joins the session's name table, and the
//! local engine still renders and translates everything. The key lives in the
//! OS credential store (see `secret`), never in the settings file.

mod client;
pub mod commands;
mod prompt;
pub mod secret;

pub use client::{CloudDetector, CloudError};
pub use prompt::{parse_names, request_body, DetectionBatch};

use serde::{Deserialize, Serialize};

/// Settings for cloud detection. The key is stored separately.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NameCloudConfig {
    pub enabled: bool,
    /// A preset id from [`PRESETS`]; unknown ids fall back to OpenAI.
    pub provider: String,
    /// Only read for the custom provider.
    pub base_url: String,
    /// Empty means the preset's default model.
    pub model: String,
}

impl Default for NameCloudConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: "openai".into(),
            base_url: String::new(),
            model: String::new(),
        }
    }
}

impl NameCloudConfig {
    pub fn normalize(&mut self) {
        if preset(&self.provider).is_none() {
            self.provider = "openai".into();
        }
        self.base_url = self.base_url.trim().chars().take(300).collect();
        self.model = self.model.trim().chars().take(100).collect();
    }

    /// The endpoint, model and request shape to use, or `None` when the
    /// custom address is not allowed.
    pub fn resolve(&self) -> Option<Endpoint> {
        let preset = preset(&self.provider).unwrap_or(&PRESETS[0]);
        let base = if preset.id == "custom" {
            allowed_base_url(&self.base_url)?
        } else {
            preset.base_url.to_string()
        };
        let model = if self.model.is_empty() {
            preset.default_model.to_string()
        } else {
            self.model.clone()
        };
        (!model.is_empty()).then(|| Endpoint {
            provider: preset.id,
            url: format!("{}/chat/completions", base.trim_end_matches('/')),
            model,
            style: preset.style,
        })
    }
}

/// How a provider wants the request worded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RequestStyle {
    /// OpenAI: `max_completion_tokens`, reasoning off, not stored.
    OpenAi,
    /// Models that always reason (Gemini 3): plain `max_tokens`, more room.
    Reasoning,
    /// Any other OpenAI-compatible server: plain `max_tokens`.
    Plain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub provider: &'static str,
    pub url: String,
    pub model: String,
    pub style: RequestStyle,
}

/// A provider the settings offer by name.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub base_url: &'static str,
    pub default_model: &'static str,
    pub models: &'static [&'static str],
    pub style: RequestStyle,
}

/// Cheap, fast models first. Checked against each provider's docs on
/// 2026-12-16; the model field stays editable for when these change.
pub const PRESETS: &[Preset] = &[
    Preset {
        id: "openai",
        label: "OpenAI",
        base_url: "https://api.openai.com/v1",
        default_model: "gpt-5.6-luna",
        models: &["gpt-5.6-luna"],
        style: RequestStyle::OpenAi,
    },
    Preset {
        id: "deepseek",
        label: "DeepSeek",
        base_url: "https://api.deepseek.com",
        default_model: "deepseek-flash",
        models: &["deepseek-flash", "deepseek-v4-pro"],
        style: RequestStyle::Plain,
    },
    Preset {
        id: "gemini",
        label: "Google Gemini",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        default_model: "gemini-3.5-flash-lite",
        models: &["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
        style: RequestStyle::Reasoning,
    },
    Preset {
        id: "custom",
        label: "Custom",
        base_url: "",
        default_model: "",
        models: &[],
        style: RequestStyle::Plain,
    },
];

pub fn preset(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|p| p.id == id)
}

/// A custom base URL is used only over HTTPS, or plain HTTP to this computer,
/// so a key never crosses the network unencrypted.
pub fn allowed_base_url(raw: &str) -> Option<String> {
    let url = reqwest::Url::parse(raw.trim()).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let host = url.host_str()?;
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1");
    match url.scheme() {
        "https" => Some(url.as_str().trim_end_matches('/').to_string()),
        "http" if local => Some(url.as_str().trim_end_matches('/').to_string()),
        _ => None,
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
