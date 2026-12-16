//! Session name table: finds the names in a show's subtitles so each one is
//! translated the same way every time it appears.
//!
//! Detection is rules over common-word lists (no model). Each accepted name is
//! rendered once by translating a short carrier sentence ("My name is X."),
//! and the rendering is then given to the translator as a terminology hint on
//! lines that contain the name. Only Chinese to English and English to Chinese
//! sessions use it.

mod carrier;
mod detector;
mod en;
mod lexicon;
mod table;
mod text;
mod zh_base;
mod zh_more;
mod zh_place;
mod zh_sets;

pub use carrier::TargetScript;
pub use detector::{AcceptedName, Detector, NameKind, SourceScript};
pub use table::{NameTable, RenderJob};

#[cfg(test)]
#[path = "detector_tests.rs"]
mod detector_tests;

#[cfg(test)]
#[path = "table_tests.rs"]
mod table_tests;
