/// What a failed Check & Repair can report (`repair-next-step.ts`).
const CODES: [&str; 35] = [
    "CORE_ASSETS_BUSY",
    "CORE_ASSETS_UNVERIFIED",
    "CORE_EXECUTABLE_MISSING",
    "CORE_INFERENCE_FAILED",
    "CORE_NOT_REGISTERED",
    "CORE_PROGRAM_PACKAGED",
    "CORE_PROGRAM_READ_ONLY",
    "CORE_PROGRAM_REMOVED",
    "CORE_READY_TIMEOUT",
    "CORE_REQUEST_TIMEOUT",
    "CORE_RUNTIME_TREE_UNVERIFIED",
    "CORE_START_FAILED",
    "CORE_STDOUT_EOF",
    "ENGINE_DOWNLOAD_CLIENT",
    "ENGINE_DOWNLOAD_FINALIZE",
    "ENGINE_DOWNLOAD_FLUSH",
    "ENGINE_DOWNLOAD_HTTP",
    "ENGINE_DOWNLOAD_INCOMPLETE",
    "ENGINE_DOWNLOAD_PAGE",
    "ENGINE_DOWNLOAD_RANGE",
    "ENGINE_DOWNLOAD_REQUEST",
    "ENGINE_DOWNLOAD_STREAM",
    "ENGINE_DOWNLOAD_WRITE",
    "ENGINE_EXTRACT_FAILED",
    "ENGINE_FILE_IN_USE",
    "ENGINE_MODEL_INTEGRITY_MISMATCH",
    "ENGINE_PARTIAL_OPEN",
    "ENGINE_PARTIAL_RESET",
    "ENGINE_REPLACE_TARGET",
    "ENGINE_RUNTIME_INVALID",
    "ENGINE_START_FAILED",
    "ENGINE_START_TIMEOUT",
    "OCR_PACK_DAMAGED",
    "OCR_PACK_IN_USE",
    "OCR_PACK_STORAGE",
];

/// The code as the report carries it, or `None` for one that is not listed.
pub(super) fn find(code: &str) -> Option<&'static str> {
    CODES.iter().find(|known| **known == code).copied()
}

#[cfg(test)]
mod tests {
    use super::super::{error_frame, Preview};

    #[test]
    fn a_failed_repair_keeps_its_code_in_the_report() {
        for code in super::CODES {
            let files = Preview::from_frame(Some(error_frame(code)))
                .files(&[])
                .unwrap();
            assert!(String::from_utf8_lossy(&files[0].1).contains(code));
        }
    }
}
