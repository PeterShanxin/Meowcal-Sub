//! The theme in use. Only the main window knows it: settings hold none until one
//! has been changed. It stays in memory until a summary reports it.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Family {
    Sketch,
    Minimal,
    Classic,
}

/// How the theme came to be the current one; `src/ui/theme.ts` decides it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    Default,
    Chosen,
    Kept,
    Switched,
    Returned,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Theme {
    pub family: Family,
    pub origin: Origin,
}
