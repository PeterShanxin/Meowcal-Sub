//! The detection request and the reading of its answer. No I/O here, so the
//! whole wording is covered by unit tests.

use super::{Endpoint, RequestStyle};
use crate::names::{NameKind, SourceScript};
use serde_json::{json, Value};

/// Most names read from one answer.
const MAX_NAMES_PER_ANSWER: usize = 20;
/// Answer room for providers that let reasoning be turned off.
const ANSWER_TOKENS: u32 = 300;
/// Gemini 3 and Claude 5 reason first, and that counts against the same limit.
const REASONING_ANSWER_TOKENS: u32 = 2_000;

/// The instruction measured in the name-table evaluation (phase 7 to 10).
const INSTRUCTION: &str = "You keep a glossary for live subtitles ({src} to {tgt}). From the \
newest lines, list proper names only: people (with titles or nicknames as written), places, \
organisations, named objects. Skip ordinary words used in their ordinary meaning. Copy the text \
exactly as it appears. One per line: kind|text, kind P, L, O or T. If none, output only: none";

/// New lines to send, with a little earlier context.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectionBatch {
    pub source: SourceScript,
    pub newest: Vec<String>,
    pub earlier: Vec<String>,
}

impl DetectionBatch {
    /// Every line that was sent; a detected name must appear in it.
    pub fn seen(&self) -> String {
        let mut all = self.earlier.clone();
        all.extend(self.newest.iter().cloned());
        all.join("\n")
    }

    fn languages(&self) -> (&'static str, &'static str) {
        match self.source {
            SourceScript::Chinese => ("Chinese", "English"),
            SourceScript::English => ("English", "Chinese"),
        }
    }

    fn user_text(&self) -> String {
        let mut text = format!("Newest lines:\n{}", self.newest.join("\n"));
        if !self.earlier.is_empty() {
            text.push_str("\n\nEarlier lines for context:\n");
            text.push_str(&self.earlier.join("\n"));
        }
        text
    }
}

/// The request for one batch, in the shape the endpoint's style expects.
pub fn request_body(endpoint: &Endpoint, batch: &DetectionBatch) -> Value {
    let (src, tgt) = batch.languages();
    let instruction = INSTRUCTION.replace("{src}", src).replace("{tgt}", tgt);
    if endpoint.style == RequestStyle::Anthropic {
        // Claude 5 models reject sampling settings and a disabled thinking
        // mode on some models, so effort is the one control sent.
        return json!({
            "model": endpoint.model,
            "max_tokens": REASONING_ANSWER_TOKENS,
            "system": instruction,
            "messages": [{"role": "user", "content": batch.user_text()}],
            "output_config": {"effort": "low"},
        });
    }
    let mut body = json!({
        "model": endpoint.model,
        "messages": [
            {"role": "system", "content": instruction},
            {"role": "user", "content": batch.user_text()},
        ],
    });
    let fields = match endpoint.style {
        RequestStyle::OpenAi => json!({
            "max_completion_tokens": ANSWER_TOKENS,
            "reasoning_effort": "none",
            "store": false,
        }),
        RequestStyle::Reasoning => json!({"max_tokens": REASONING_ANSWER_TOKENS}),
        RequestStyle::DeepSeek => json!({
            "max_tokens": ANSWER_TOKENS,
            "temperature": 0,
            "thinking": {"type": "disabled"},
        }),
        RequestStyle::Plain | RequestStyle::Anthropic => {
            json!({"max_tokens": ANSWER_TOKENS, "temperature": 0})
        }
    };
    if let (Some(body), Some(fields)) = (body.as_object_mut(), fields.as_object()) {
        body.extend(fields.clone());
    }
    body
}

/// The answer text: the first choice of a chat-completions response, or the
/// text blocks of a Messages response (thinking blocks are skipped).
pub fn answer_text(response: &Value) -> Option<String> {
    if let Some(choices) = response.get("choices") {
        return choices
            .get(0)?
            .get("message")?
            .get("content")?
            .as_str()
            .map(str::to_string);
    }
    let text: Vec<&str> = response
        .get("content")?
        .as_array()?
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .collect();
    (!text.is_empty()).then(|| text.join("\n"))
}

/// Reads "kind|text" lines. Anything else, including "none", is skipped.
pub fn parse_names(answer: &str) -> Vec<(String, NameKind)> {
    let mut names: Vec<(String, NameKind)> = Vec::new();
    for line in answer.lines() {
        let line = line
            .trim()
            .trim_start_matches(['-', '*', '•'])
            .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == ')')
            .trim();
        let Some((kind, text)) = line.split_once('|') else {
            continue;
        };
        let kind = match kind.trim().to_ascii_uppercase().as_str() {
            "P" => NameKind::Person,
            "L" => NameKind::Place,
            "O" => NameKind::Organization,
            "T" => NameKind::Thing,
            _ => continue,
        };
        let text = text
            .trim()
            .trim_matches(['"', '\'', '`', '「', '」'])
            .trim();
        if text.is_empty() || names.iter().any(|(seen, _)| seen == text) {
            continue;
        }
        names.push((text.to_string(), kind));
        if names.len() == MAX_NAMES_PER_ANSWER {
            break;
        }
    }
    names
}
