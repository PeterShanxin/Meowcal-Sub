//! Where Core and its files are. A browser adds its own arguments, which are ignored here.

use std::ffi::OsString;
use std::io::{Error, ErrorKind, Result};
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Options {
    pub core: PathBuf,
    pub translation_core: PathBuf,
    pub storage_root: Option<PathBuf>,
    pub timings: Option<PathBuf>,
}

impl Options {
    pub fn from_args(args: impl Iterator<Item = OsString>) -> Result<Self> {
        let mut core = None;
        let mut translation_core = None;
        let mut storage_root = None;
        let mut timings = None;
        let mut args = args;
        while let Some(name) = args.next() {
            let slot = match name.to_str() {
                Some("--core") => &mut core,
                Some("--translation-core") => &mut translation_core,
                Some("--storage-root") => &mut storage_root,
                Some("--timings") => &mut timings,
                _ => continue,
            };
            let value = args
                .next()
                .ok_or_else(|| Error::new(ErrorKind::InvalidInput, "Missing argument value"))?;
            *slot = Some(PathBuf::from(value));
        }
        let core = match core {
            Some(core) => core,
            None => beside_this_program()?,
        };
        Ok(Self {
            translation_core: translation_core.unwrap_or_else(|| core.clone()),
            core,
            storage_root,
            timings,
        })
    }
}

fn beside_this_program() -> Result<PathBuf> {
    let name = format!("meowcal-core{}", std::env::consts::EXE_SUFFIX);
    Ok(std::env::current_exe()?.with_file_name(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Options> {
        Options::from_args(args.iter().map(OsString::from))
    }

    #[test]
    fn ignores_what_the_browser_adds() {
        let options = parse(&[
            "--core",
            "core.exe",
            "chrome-extension://abc/",
            "--parent-window=0",
        ])
        .unwrap();
        assert_eq!(options.core, PathBuf::from("core.exe"));
        assert_eq!(options.translation_core, options.core);
    }

    #[test]
    fn looks_for_core_beside_itself() {
        let options = parse(&[]).unwrap();
        assert_eq!(
            options.core.parent(),
            std::env::current_exe().unwrap().parent()
        );
    }

    #[test]
    fn refuses_an_option_without_a_value() {
        assert!(parse(&["--core"]).is_err());
    }
}
