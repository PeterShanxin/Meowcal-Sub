use std::{env, fs, path::PathBuf};

fn main() {
    // Take the small, dependency-free source-text helpers from exactly the app
    // under replay, not a second hand-maintained implementation.
    let path = "../../src-tauri/src/llm/prompt_router.rs";
    println!("cargo:rerun-if-changed={path}");
    let source = fs::read_to_string(path).expect("read app source");
    let start = source.find("pub fn is_untranslatable_text(").expect("find text eligibility");
    let end = start + source[start..].find("pub(super) fn truncate_chars(").expect("find end of helpers");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("app_text_eligibility.rs"), &source[start..end]).expect("write replay helpers");
}
