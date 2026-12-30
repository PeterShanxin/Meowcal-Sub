//! First-setup fault drill: the real Core process installs from a local server
//! that fails on script. Limits run at a tenth of their shipped length.
mod drill;
mod server;

mod bad_answers;
mod engine;
mod files;
mod kept_model;
mod named_failures;
mod packaged;
mod process;
mod slow_source;
mod sources;
mod updated_runtime;
