//! Translates subtitle lines, always the newest ones first.

use crate::browser::Browser;
use crate::core_process::{CoreError, CoreProcess, Lifeline};
use crate::messages::{Part, Reply};
use crate::options::Options;
use crate::queue::Queue;
use crate::reader::Load;
use crate::timings::Timings;
use crate::worker::Worker;
use serde_json::{json, Value};
use std::sync::Arc;

const TRANSLATE_LIMIT_MS: u32 = 15_000;
const MAX_FAILURES: u32 = 3;

pub type Translator = Worker<String>;

pub fn start(
    options: Options,
    target: String,
    load: Arc<Load>,
    browser: Arc<Browser>,
    timings: Arc<Timings>,
) -> Translator {
    Worker::start(browser.clone(), move |lines, lifeline| {
        run(
            &options, &target, &load, lines, lifeline, &browser, &timings,
        )
    })
}

fn run(
    options: &Options,
    target: &str,
    load: &Load,
    lines: &Queue<String>,
    lifeline: &Arc<Lifeline>,
    browser: &Browser,
    timings: &Timings,
) -> Result<(), CoreError> {
    let mut core = CoreProcess::start(&options.translation_core, options, lifeline)?;
    let known = languages(&mut core)?;
    let language = known
        .iter()
        .find(|language| language["tag"] == target)
        .ok_or(CoreError::new("language-unknown"))?;
    core.request("ready", json!({}))?;
    load.translation_is_on(&core.request("status", json!({}))?["acceleration"]);
    let _ = browser.send(&Reply::Ready(Part::Translator));
    let mut failures = 0;
    while let Some(line) = lines.next() {
        let started = timings.now();
        let translation = match translate(&mut core, language, &line) {
            Ok(translation) => {
                failures = 0;
                Some(translation)
            }
            Err(error) => {
                failures += 1;
                if failures == MAX_FAILURES {
                    return Err(error);
                }
                // One failed line leaves Core usable, but its engine may have to start again.
                core.request("ready", json!({}))?;
                None
            }
        };
        timings.write(&json!({ "started": started, "translated": timings.now() }));
        let _ = browser.send(&Reply::Translated { line, translation });
    }
    Ok(())
}

/// The languages Core can translate into.
pub fn languages(core: &mut CoreProcess) -> Result<Vec<Value>, CoreError> {
    let mut answer = core.request("languages", json!({}))?;
    let Value::Array(languages) = answer["languages"].take() else {
        return Err(CoreError::new("engine-failed"));
    };
    Ok(languages
        .into_iter()
        .filter(|language| language["translation"] == true)
        .map(|language| json!({ "tag": language["tag"], "promptName": language["promptName"] }))
        .collect())
}

fn translate(core: &mut CoreProcess, language: &Value, line: &str) -> Result<String, CoreError> {
    // The desktop app's request, without its names, checks and second attempt.
    let request = json!({
        "model": core.model,
        "messages": [{ "role": "user", "content": prompt(language, line) }],
        "temperature": 0.7, "top_k": 20, "top_p": 0.6, "repeat_penalty": 1.05, "max_tokens": 120,
    });
    let answer = core.request(
        "complete",
        json!({ "request": request, "timeoutMs": TRANSLATE_LIMIT_MS }),
    )?;
    let text = answer["choices"][0]["message"]["content"].as_str();
    match text.map(str::trim) {
        Some(text) if !text.is_empty() => Ok(text.into()),
        _ => Err(CoreError::new("engine-failed")),
    }
}

/// The model was trained with a Chinese prompt when either language is Chinese.
fn prompt(language: &Value, line: &str) -> String {
    let name = |of: &str| language["promptName"][of].as_str().unwrap_or_default();
    let to_chinese = language["tag"]
        .as_str()
        .is_some_and(|tag| ["zh", "yue"].contains(&tag.split('-').next().unwrap_or_default()));
    if to_chinese || is_chinese(line) {
        format!(
            "将以下文本翻译为{}，注意只需要输出翻译后的结果，不要额外解释：\n\n{line}",
            name("zh")
        )
    } else {
        format!(
            "Translate the following segment into {}, without additional explanation.\n\n{line}",
            name("en")
        )
    }
}

fn is_chinese(line: &str) -> bool {
    let has = |from, to| line.chars().any(|letter| (from..=to).contains(&letter));
    has('\u{3400}', '\u{9fff}') && !has('\u{3040}', '\u{30ff}') && !has('\u{ac00}', '\u{d7af}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_chinese_prompt_when_either_language_is_chinese() {
        let chinese = json!({ "tag": "zh-Hans", "promptName": { "zh": "中文", "en": "Chinese" } });
        let english = json!({ "tag": "en", "promptName": { "zh": "英语", "en": "English" } });
        assert!(prompt(&chinese, "Hello").starts_with("将以下文本翻译为中文"));
        assert!(prompt(&english, "你好").starts_with("将以下文本翻译为英语"));
        assert!(prompt(&english, "日本の夜").starts_with("Translate the following segment into"));
    }
}
