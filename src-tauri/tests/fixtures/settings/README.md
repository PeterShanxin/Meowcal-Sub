# Settings files of released versions

Each `config.json` here came from the release it is named after, with every
setting changed from its default. A release that writes the same file as the one
before it has no file of its own. The code of that release was built for Windows,
and its own settings types and save function wrote the file. Three settings that
only the interface knows were added by hand before the save: `appearance`,
`autoCheckUpdates` and `lastUpdateCheckTimeMs`, and `overlay.lightBackground`
until 0.12.2. Device names, paths and addresses are made up.

`src-tauri/src/config_history_tests.rs` and
`frontend-tests/unit/settings-history.test.ts` load every file with the current
code. When a change adds or renames a setting, copy the newest file to the
version that ships the change and edit the copy. Do not edit the file of a
version that is already out.
