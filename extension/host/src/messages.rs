//! What the extension and this program say to each other.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Request {
    /// Asks what is installed. Starts no translation.
    Check {},
    /// Starts reading and translating into `target`, a language tag.
    Open {
        target: String,
    },
    Frame(Frame),
    /// The lines to translate now. They replace lines that are still waiting.
    Lines(Vec<String>),
}

#[derive(Debug, Deserialize)]
pub struct Frame {
    /// Comes back with the text, because the video can jump meanwhile.
    pub id: u64,
    pub width: u32,
    pub height: u32,
    /// Rows of RGBA pixels, in Base64, because a browser message is JSON.
    pub pixels: String,
    /// When the browser took the picture, in milliseconds since 1970.
    pub at: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reply {
    #[serde(rename_all = "camelCase")]
    Checked {
        model_installed: bool,
        languages: Vec<Value>,
    },
    /// One of the two is ready. Work can start once both are.
    Ready(Part),
    Read {
        id: u64,
        lines: Vec<TextLine>,
    },
    /// Without a translation when Core failed at this line.
    Translated {
        line: String,
        translation: Option<String>,
    },
    Error(String),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Part {
    Reader,
    Translator,
}

/// One row of text. `top` and `bottom` are fractions of the picture's height.
#[derive(Debug, PartialEq, Serialize)]
pub struct TextLine {
    pub text: String,
    pub top: f64,
    pub bottom: f64,
}
