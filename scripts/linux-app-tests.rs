//! Runs the application's dependency-free policy tests from their production
//! sources, without linking the Windows/Tauri composition root.

#[path = "../src-tauri/src/http_port.rs"]
pub mod http_port;
#[path = "../src-tauri/src/names/mod.rs"]
pub mod names;
#[path = "../src-tauri/src/ocr_corruption.rs"]
pub mod ocr_corruption;
#[path = "../src-tauri/src/page_text.rs"]
pub mod page_text;
#[path = "../src-tauri/src/pipeline_pacing.rs"]
pub mod pipeline_pacing;
#[path = "../src-tauri/src/pipeline_session.rs"]
pub mod pipeline_session;
#[path = "../src-tauri/src/subtitle_activity.rs"]
pub mod subtitle_activity;
#[path = "../src-tauri/src/subtitle_queue.rs"]
pub mod subtitle_queue;
#[path = "../src-tauri/src/subtitle_timing.rs"]
pub mod subtitle_timing;
#[path = "../src-tauri/src/llm/text_utils.rs"]
pub mod text_utils;
#[path = "../src-tauri/src/translation_eligibility.rs"]
pub mod translation_eligibility;

pub mod llm {
    pub use crate::text_utils;
}
