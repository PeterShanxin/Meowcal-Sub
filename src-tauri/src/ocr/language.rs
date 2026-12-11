use meowcal_core::ocr::Engine;

/// Convert Windows OCR language aliases to the stable tags used by app config.
///
/// Windows may report script-qualified tags such as `zh-Hans-CN`, while older
/// Meowcal Sub configs and the UI use `zh-CN`. Keep the normalization at the
/// WinRT boundary so every caller benefits, including migrated configs.
pub fn normalize_language_tag(tag: &str) -> String {
    let normalized = tag.trim().replace('_', "-");
    let lower = normalized.to_ascii_lowercase();
    let parts: Vec<&str> = lower.split('-').collect();

    if parts.first() == Some(&"zh") {
        let has_hans = parts.contains(&"hans");
        let has_hant = parts.contains(&"hant");
        let region = parts.last().copied();
        if has_hans || region == Some("cn") || region == Some("sg") {
            return "zh-CN".to_string();
        }
        if has_hant || matches!(region, Some("tw" | "hk" | "mo")) {
            return "zh-TW".to_string();
        }
    }

    normalized
}

/// A Windows reader takes its own OCR tag, which may differ from the subtitle tag.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum SessionReader<'a> {
    Embedded,
    #[cfg(feature = "ocr-reader-eval")]
    Evaluation,
    Windows(&'a str),
}

impl<'a> SessionReader<'a> {
    pub fn for_language(
        configured: Engine,
        source: &'a crate::language_catalog::Language,
    ) -> Result<Self, String> {
        if configured == Engine::PpOcrV6 && source.embedded {
            Ok(Self::Embedded)
        } else {
            source
                .windows_tag
                .as_deref()
                .map(Self::Windows)
                .ok_or_else(|| "OCR_LANGUAGE_UNAVAILABLE".to_owned())
        }
    }

    pub fn open(self) -> Result<super::CoreOcr, super::OcrError> {
        match self {
            #[cfg(feature = "ocr-reader-eval")]
            Self::Evaluation => crate::reader_eval::open(),
            Self::Embedded => super::CoreOcr::pp_ocr(),
            Self::Windows(tag) => super::CoreOcr::with_windows_tag(tag),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reader_choice_uses_the_resolved_language() {
        let catalog = crate::language_catalog::fixture();
        let reader = |engine, tag| {
            SessionReader::for_language(engine, catalog.resolve(tag).unwrap()).unwrap()
        };
        assert_eq!(
            reader(Engine::PpOcrV6, "ko"),
            SessionReader::Windows("ko-KR")
        );
        assert_eq!(reader(Engine::PpOcrV6, "zh-CN"), SessionReader::Embedded);
        assert_eq!(
            reader(Engine::Windows, "en-GB"),
            SessionReader::Windows("en-US")
        );
    }

    #[test]
    fn normalizes_simplified_chinese_aliases() {
        for alias in ["zh-Hans-CN", "zh-Hans", "zh_CN", "zh-SG"] {
            assert_eq!(normalize_language_tag(alias), "zh-CN");
        }
    }

    #[test]
    fn normalizes_traditional_chinese_aliases() {
        for alias in ["zh-Hant-TW", "zh-Hant", "zh_HK", "zh-MO"] {
            assert_eq!(normalize_language_tag(alias), "zh-TW");
        }
    }

    #[test]
    fn leaves_other_tags_unchanged_apart_from_separator_cleanup() {
        assert_eq!(normalize_language_tag(" ja-JP "), "ja-JP");
        assert_eq!(normalize_language_tag("en_US"), "en-US");
    }
}
