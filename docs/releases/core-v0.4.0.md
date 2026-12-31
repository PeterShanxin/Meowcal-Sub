# Meowcal Core 0.4.0

## Improvements

- In the Microsoft Store edition, the translation engine now runs from the installed package, which Microsoft signs. Before, Smart App Control could block the engine because Core unpacked it to its own storage folder (#739).
- The engine now uses LLVM's OpenMP library in place of Microsoft's. The engine version and its translations stay the same.
- After an update, Core installs the new engine from its own program file and keeps the downloaded model. Nothing is downloaded again.
- The first start after the update runs the automatic speed check once.

## API

- `--version-json` reports `packagedRuntime`: the runtime ID when the engine files are in `runtime/<runtime id>` beside the program, otherwise `null`. A damaged folder stops setup with `CORE_PROGRAM_PACKAGED`.
- The status field `downloads.runtimeBytes` is always `null`, because Core brings its base engine and no longer downloads it. A plain `cargo build` without the embedded archive stops setup with `CORE_ASSETS_UNVERIFIED`.
- Setup no longer reports `Runtime: <percent>` for a base engine download.

## License

`LICENSE` includes the LLVM OpenMP license, Apache License 2.0 with LLVM Exceptions.
