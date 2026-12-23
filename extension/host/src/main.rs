//! The program a browser starts for the extension. It carries pictures and subtitle lines between
//! the browser and Meowcal Core, and ends when the browser closes the connection.

mod browser;
mod core_process;
mod messages;
mod options;
mod queue;
mod reader;
mod timings;
mod translator;
mod worker;

use browser::Browser;
use core_process::{CoreError, CoreProcess, Lifeline};
use messages::{Reply, Request};
use options::Options;
use reader::{Load, Reader};
use std::io::stdin;
use std::sync::Arc;
use timings::Timings;
use translator::Translator;

fn main() -> std::io::Result<()> {
    let options = Options::from_args(std::env::args_os().skip(1))?;
    let browser = Arc::new(Browser::new(std::io::stdout()));
    let timings = Arc::new(Timings::open(options.timings.as_deref())?);
    let mut input = stdin().lock();
    let mut session = None;

    while let Some(message) = browser::read(&mut input)? {
        match serde_json::from_slice(&message) {
            Ok(Request::Check {}) => browser.send(&check(&options))?,
            Ok(Request::Open { target }) => {
                // The old one gives its memory back first.
                drop(session.take());
                session = Some(Session::start(&options, target, &browser, &timings));
            }
            Ok(Request::Frame(frame)) => {
                if let Some(session) = &session {
                    session.reader.want([frame]);
                }
            }
            Ok(Request::Lines(lines)) => {
                if let Some(session) = &session {
                    session.translator.want(lines);
                }
            }
            Err(_) => browser.send(&Reply::Error("invalid-message".into()))?,
        }
    }
    Ok(())
}

/// Reading and translating run in separate Core processes, because one process answers one
/// request at a time.
struct Session {
    reader: Reader,
    translator: Translator,
}

impl Session {
    fn start(
        options: &Options,
        target: String,
        browser: &Arc<Browser>,
        timings: &Arc<Timings>,
    ) -> Self {
        let load = Arc::new(Load::default());
        Self {
            reader: reader::start(
                options.clone(),
                load.clone(),
                browser.clone(),
                timings.clone(),
            ),
            translator: translator::start(
                options.clone(),
                target,
                load,
                browser.clone(),
                timings.clone(),
            ),
        }
    }
}

impl Drop for Session {
    /// Both end at the same time. The browser gives this program only a moment to finish.
    fn drop(&mut self) {
        self.reader.stop();
        self.translator.stop();
    }
}

fn check(options: &Options) -> Reply {
    match inspect(options) {
        Ok(reply) => reply,
        Err(error) => Reply::Error(error.code),
    }
}

fn inspect(options: &Options) -> Result<Reply, CoreError> {
    let lifeline = Arc::new(Lifeline::default());
    let mut core = CoreProcess::start(&options.translation_core, options, &lifeline)?;
    let model_installed = core.request("status", serde_json::json!({}))?["installed"] == true;
    let languages = translator::languages(&mut core)?;
    Ok(Reply::Checked {
        model_installed,
        languages,
    })
}
