use crate::ocr::{Engine, PP_OCR_MAX_THREADS};
use crate::protocol::Error;

pub(super) fn validate_options(
    engine: Engine,
    language: Option<&str>,
    max_threads: Option<u8>,
    recognizer: Option<&str>,
) -> Result<(), Error> {
    if recognizer.is_some() && engine != Engine::PpOcrV6 {
        return Err(Error::new(
            "INVALID_PARAMS",
            "recognizer applies only to PP-OCRv6",
        ));
    }
    if language.is_some_and(|tag| tag.is_empty() || tag.len() > 128) {
        return Err(Error::new("INVALID_PARAMS", "Invalid language tag"));
    }
    if engine == Engine::PpOcrV6 && language.is_some() {
        return Err(Error::new("INVALID_PARAMS", "PP-OCRv6 takes no language"));
    }
    if let Some(threads) = max_threads {
        if engine != Engine::PpOcrV6 {
            return Err(Error::new(
                "INVALID_PARAMS",
                "maxThreads applies only to PP-OCRv6",
            ));
        }
        if !(1..=PP_OCR_MAX_THREADS).contains(&usize::from(threads)) {
            return Err(Error::new(
                "INVALID_PARAMS",
                "maxThreads must be within 1..=4",
            ));
        }
    }
    Ok(())
}
