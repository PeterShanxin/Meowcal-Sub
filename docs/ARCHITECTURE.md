# Architecture

This document describes the live Meowcal Sub architecture and the reviewed
boundaries for its staged redesign.
[ADR-0001](adr/0001-curated-local-translation-stack.md) owns the product
decision: Tauri 2, Rust, and Tencent HY-MT in normal mode;
[ADR-0007](adr/0007-embedded-pp-ocr-recognizer.md) makes PP-OCRv6 in Core the
default recognizer, with Windows OCR selectable.
[ADR-0004](adr/0004-versioned-meowcal-core.md) defines the independent Core
runtime shared with Meowcal Sub 2. [`adr/README.md`](adr/README.md) says which decisions belong in
an ADR and which belong here.

In subtitle mode the App filters PP-OCRv6 lines with a low weighted confidence
before subtitle tracking. Missing scores preserve the line. Windows OCR and
**Translate any text** do not apply this filter.

With Windows OCR, subtitle mode first reads only the white text in an area.
The configured read of the whole area is added when none of that text can be
the subtitle: it has stood unchanged for six seconds, as a watermark does, or it
has no words in the source language's script. Lines the two reads share are kept
once.

In subtitle mode the app keeps up to two built-in PP-OCRv6 readings per area.
Two readings share a 2 MiB pixel budget; a larger picture, up to 8 MiB, is kept
alone. Reuse requires identical dimensions and BGRA bytes, the same live reader
and thread count, and less than one second since the request began. A hit does
not extend the deadline. Changing the area, retrying capture, OCR failure and
stopping clear both readings. Each observation still goes through subtitle
tracking and translation policy. Recognition packs, Windows OCR, **Translate
any text**, verbose logging and reader evaluation always use the normal
recognition path.

## Runtime shape

The desktop process owns the application lifecycle, Windows integration, and
translation session. Four webviews provide the setup/main window, selector,
subtitle overlay, and setup wizard. Vite builds them as a static multi-page
frontend. Browser development mode serves the same entries and maps bridge
calls to a loopback-only Rust HTTP adapter.

Once the Tauri app is built, one blocking worker verifies the bundled Core
resources with the shared SHA-256 reader, loads settings and configures
Core storage. It preserves the migration paths until Core can import them.
Tauri creates the main and overlay windows concurrently with this work.
Setup receives the result before publishing settings and opening the startup
gate. The worker must never wait for the UI event loop. After handing over
the configuration, it can start the dedicated OCR process if Core returned
a status and the reader is idle. It performs only the handshake. A queued
connection skips a stopped engine. If shutdown or reconfiguration occurs
during the handshake, the worker closes its stale connection. Home asks for
the current Windows recognition languages on each refresh and can open the
reader itself if necessary.

After restoring the hidden window, the app records its size and position.
The window is ready for presentation once two consecutive valid readings
at least 25 ms apart match. The existing fallback runs after 80 checks.
Home starts the language query while registering for pair changes. It
waits for that listener before reading settings and applies any newer
pair to the result.
It registers independent listeners together and enables shortcuts last.
Home owns each subscription as soon as it resolves. Closing Home or a
failed registration releases the others, including any that arrive late.
A pending setup response cannot reopen Home or schedule an update after
Home closes.

Each Start owns its progress subscription. Cancelling it releases that
subscription immediately. A late status reply must still belong to the
active request before it can load the translation model. An earlier
warmup shared with Home keeps its own result. A live Start waits for
that warmup and checks the current execution policy again.

On native startup the main window remains hidden until the frontend confirms
completed setup. When Core reports an engine already registered by the app,
setup offers a completion screen instead of another download. Initial setup
completion is recorded when the user opens the app; cancelling it exits the app.
`src/ui/setup-lines.ts` reads the progress lines that Core sends. Each one updates
the item it is about and one bar for the whole install (`src/ui/setup-overall.ts`).
Downloads fill the bar by size, and the checks, the speed test, and the sample
translation each have a fixed share. A measured download sets the bar exactly,
so a file that starts again moves it back. Every other step only moves it forward.
The line above the bar names the current step, or says that a download has stalled.
The bar stays below 100% until the completion page opens.
The wizard keeps the latest 200 output lines for copying setup diagnostics.
When setup stops, the wizard shows the reason code that starts the Core or app
error, and text from `src/ui/setup-failure.ts`. The rest of the error appears
only in the copied diagnostics. A failed engine check marks the translation
engine, and the downloaded model stays done. If that check finds damaged engine
files, **Try again** installs them again. When Core cannot run from the app's
own files, direct installations offer **Repair**. If Windows reports a missing
Core library (`0xc0000135`), Setup offers **Download Meowcal Sub** instead.
Store installations offer **Open Windows Settings** as soon as the program
failure is known.
Setup groups missing readers from the source catalog by pack ID. It initially
selects only the pack needed by the chosen subtitle language. Explicit choices
override this default. Install freezes the list and downloads one pack at a
time, routing progress by ID. Retry and Skip resume the list without repeating
finished downloads.

While the stored pair is still the one from `AppConfig::default()`, first-time
setup shows an empty subtitle language and the Windows display language as the
translation (`preferDisplayLanguage`). On each reopen, Setup reads the saved
pair again. Only the latest read can enable Continue. Setup saves the pair when the install
starts, so an empty language never reaches the saved settings. While a step
misses an answer, its main button stays focusable with `aria-disabled`, names what
is missing, and moves the focus there when pressed.

Area selection returns both the saved region and the user's start intent. A
save-only confirmation persists the region without starting a session; exiting
without saving leaves the previous region intact. The request ID and native
display token still guard every confirmed region. With **Find subtitles
automatically** (Settings, Beta, off by default) on, Start needs no selection: the session finds its areas
itself (see the subtitle-area entries under Shared contracts).

```text
main/setup UI ─┐
selector UI ───┼─ TauriBridge ─ commands / HTTP adapters ─ application services
overlay UI ────┤                                      │
wizard UI ─────┘                                      ├─ capture + OCR policy
                                                      ├─ translation pipeline
                                                      ├─ Core process adapters
                                                      ├─ persisted config
                                                      └─ native Tauri windows
```

Browser mode is an adapter-contract test surface. It does not implement or
prove Windows capture, OCR, native windows, tray behavior, or installation.
When a reviewed Core lock exists, its browser backend fetches that release and
builds without the source-candidate feature. `npm run dev:backend:source-candidate`
is the explicit local-Core path.

## Meowcal Core

`core/` builds independently of the Tauri application. Its versioned Windows
executable owns HY-MT artifacts, installation/recovery, execution policy, model
requests, and native OCR. Both applications use the same JSON API over inherited
standard input/output. They pin a Core version and reject an incompatible
handshake. The Rust and Python consumers are transport adapters, not alternative
engine implementations.

OCR runs in a separate Core process from inference. Each application retains
its capture and preprocessing pipeline, including Sub 1's frame budgets and
line geometry and Sub 2's corroborated white-text pass. Core does not select a
subtitle band, match a subtitle file, or decide which text belongs on screen.

On x64, `CaptureOcr` gives each embedded CPU subtitle area a fresh ID when
its recent readings reset. With the [Core](../core/README.md) capability
`ocrSubtitleArea`, unchanged strokes can reuse detection boxes for up to
three reads within one second. Core checks for new text across the whole
area and recognizes the current picture. Pixel-identical pictures still use
the app's existing one-second reading cache.

The [experimental DirectX detector](../core/README.md#experimental-directx-subtitle-detection)
requires `translation.ocr.gpuDetection` (default `false`, including upgrades).
Sub 1 snapshots it at capture start. It does not change the translation
device, reader profile or quality preset. The App checks the
physical crops of all active lanes after each layout change. Only a reader
that advertises `ocrLayoutDirectXOptIn` can receive the optional `directxLayout`
frame hint. Only the exact mixed pair or four matching physical areas listed
in the Core guide qualify. One session owns at most three bindings.
The App checks CPU compatibility mode, recovery locks, translation readiness
and the thread budget again before writing the request. Automatic CPU
translation keeps two reader threads and GPU translation keeps four.
Only an eligible Windows x64 or ARM64 device with a matching adapter ID
and current memory budget can start the detector. The first detected text
for each binding must match RTen's regions before GPU results take over. A scan never inherits the hint.
RTen handles the first frame, changed sizes, preparation and failures. A
worker timeout discards the binding. A late map cannot enter another frame.

For a recognizer pack with script `Arab`, Core joins detections on each
horizontal row and returns the rows in logical Unicode order. The pack
manifest supplies the script. The language registry owns source admission.

Core storage is partitioned by client, profile, version, and architecture
([ADR-0005](adr/0005-client-partitioned-core-storage.md)). Cross-process leases
prevent installation from replacing files in use. Other Core partitions supply
verified assets as hard links; legacy import copies, leaving the previous
application installation available for rollback. The runtime that Core carries
counts as available, so an update that changes it needs only the saved model.
`core/src/storage_reclaim.rs` removes a client's stale versions and links identical models. Neither
application's update changes the other's pin.

If the saved executable or model exists, startup selects the usual Core
storage and legacy import roots and reads status before OCR preconnection.
Only when both files are missing does Core watch the saved root alone.
Home opens while `engine_search.rs` checks the old parent and its direct
children, the default Core and app caches, and the same path or folder
name on other fixed local drives. Guessed paths exclude network drives
and junctions. The saved folder and **Choose folder** remain explicit choices.

One background worker handles search, folder selection and repair in order.
It checks one file at a time without writing probes, verifies sizes, SHA-256
hashes and the runtime tree, then tries verified locations in order. It waits
for maintenance before switching Core. Core finds partitions of the destination
itself. The app removes temporary import sources before releasing their shared
locks. A successful connection starts the usual idle timer and refreshes the
subtitle languages, Windows languages and readers.

Home shows **Checking files…** until the search and download estimate finish.
Every five seconds it checks drive letters and the saved folder’s file sizes
and modification times. A change starts a new search. If saving the location
or calculating the size fails, Home waits for **Try again**.

**Repair** uses the saved location when writable, otherwise the channel
default. It checks the destination and download list again before installing.
A change requires a new press. Zero-byte repairs use Core’s offline check.
For mixed downloads the app stops Core on the first progress message for an
unapproved component. Core does not wait for permission after that message.

Reader changes, CPU mode, recognition profiles and Settings repair wait for
the same worker. Other preferences remain editable. Recovery, Setup and
Settings repair save the four engine fields against the latest settings and
clear recovery together. Failure or cancellation restores the previous Core
storage selection.

Core's optional PP-OCRv5 recognizers use the same partition boundary. The
version carries forward previously installed, still-pinned packs before reclaim,
including packs for languages the client has never selected. Siblings share
verified models and dictionaries by hard link or verified copy within the same
storage base. Core also embeds the dictionaries for offline repair. A separate lock for the active pack lets
other packs be installed or removed while OCR is running.
Settings and Home share one pack operation. The app reports progress on
`recognition-pack` and releases the dedicated Core process after completion
or cancellation. Check & Repair checks the active reader after Core checks
the packs and preserves both findings. A pack or model download requires explicit
consent.
After a failure, `repair-next-step.ts` turns the first known cause into the
user's next step; it shares the texts of Setup's failures.
[Pack storage and API](../core/README.md#recognition-pack-storage-and-repair)

## Live pipeline

The current session path is:

```text
capture -> OCR in Core -> per-area lane (band/text eligibility -> stable cue FIFO)
        -> serial translation/validation -> readable FIFO presentation -> overlay
```

A session captures one monitor and holds a set of subtitle areas, each with its
own lane (`capture_lane.rs`: band filter, translator state, notices;
`capture_lane/settle.rs`: when an area is shown and when it goes). `capture_loop.rs` coordinates capture and recognition across the lanes,
and `capture_scan.rs` adds the periodic whole-screen scan that finds areas. `subtitle_queue.rs` and its
observation module own stable cue identity, pending work, the active source and
display lifetime. For cue identity, a missing space between an initial
English subject pronoun and `can't` does not break confirmation. The translation
worker receives the original confirming text. `pipeline_translation.rs` runs one inference worker while
`pipeline_translation/presentation.rs` presents completed cues in FIFO order.
`TranslationManager`
owns backend selection, fallback, the session name table, and diagnostics;
`llm/translation_planner.rs` owns the context-tier progression state machine
(degradation on timeout, persisted effective tier) above one
attempt; `llm/translation_attempt.rs` owns the single-backend attempt/transient-retry
state machine (request, validation invocation, typed outcome, attempt-level
diagnostics). `LocalEngineBackend` sends managed HY-MT requests through
`llm/core_translation.rs` and the Core process adapter. The backend also
supports legacy Foundry CLI discovery and service lifecycle. Compatibility HTTP
execution and API-namespace discovery remain in `llm/transport_http.rs`
(`HttpTransport`).

### Session sequence and event ordering

1. **Start.** `start_translation` takes a start intent (`StartAreas`): `find`
   starts with no area and lets the scan find them; `last` restores `last_areas`;
   `drawn` first opens the selector with **Confirm and start**, where
   `area_selection.rs` correlates the confirmation. Home's main button sends
   `find` when `find_subtitles` is on and `drawn` otherwise; **Use last areas**
   sends `last`. Each global shortcut matches one button: the select shortcut
   (Ctrl+Alt+R by default) sends what the main button sends, for the screen under
   the pointer; the start shortcut (Ctrl+Alt+T) sends `last` when that screen has
   saved areas, else what the main button sends. The controller saves settings and
   waits for engine readiness, and the backend validates the display (and, for
   `last`, the saved monitor) before starting capture.
   `session_languages.rs` opens the reader in Core's OCR process before announcing
   the session and launching capture.
2. **Capture loop.** `capture_loop.rs` starts the translation workers, then repeats:
   capture, OCR, and for each area its lane (band filter, eligibility gate,
   `Translator::observe`). When the set allows finding, the scan runs on its own
   schedule. A found area appears with its first line.
3. **Translation.** One inference worker takes the oldest queued cue that has
   no result. The worker never runs two cues at once.
4. **Presentation.** A display loop checks the FIFO head every 25 ms and emits
   a line or a clear when the reading rules below allow it.
5. **Stop.** Stop, an area edit that moves an area's pixels, or display loss invalidates the session or
   translation generation; see `session_lifecycle.rs` and `display_session.rs`.
   After a display loss, a new selection or start waits for the lost session to end
   (`AppState::running_unless_lost`), and a selection takes the notice away.

On confirm or cancel, `entries/selector.ts` waits for the bars' exit animations
to finish or cancel, with a one-second limit for stalled animations. Reduced
motion skips this wait. Both paths allow one frame without bars before hiding
the window, because the reused window shows its last frame when it reopens.

Every subtitle display event is a `translation-update` carrying `sessionId`,
`captureId`, `cueId`, `updateId`, and `areaId` (the area whose subtitle it is). `pipeline_session.rs` issues session,
capture and update IDs; the subtitle queue issues cue IDs.
`updateId` increases for every displayed line, clear, and notice in a session.
The island accepts updates for the bound session in order of increasing `updateId` (`pipeline-update.ts`). Notices are emitted only while
the queue is idle, so they cannot overtake or displace a queued subtitle.

The target path keeps the stages explicit. Every result carries a typed state:
translated, source-only, rejected, transient failure, cancelled, or stale.
Source OCR is never represented as successful translation.
An active cue retries after a cooldown when transport or engine recovery can
resolve its failure. Deterministic output rejection does not retry the same cue.

### Timeouts, cancellation, and recovery budgets

| Operation                                                                                 | Budget                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | On expiry or failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One subtitle translation (`pipeline_deadline.rs`)                                         | 5 s per cue on GPU or NPU. On the managed CPU engine the cue waits for the configured `local_engine.timeout_ms` (30 s by default, never under 5 s), and one attempt can spend all of that budget less 400 ms, with or without context. A translated line that took 5 s or more is marked slow: the island shows a notice after two slow lines among the last five, and the session counts `TRANSLATION_SLOW` in its local diagnostics. Other local-engine attempts are capped at 2.5 s. | A completed transient failure can retry within the same budget. On timeout, the cue reports engine slow, the line on screen stays, and the cue may retry while its source is visible. Core cancels its CPU inference HTTP request when the remaining budget expires. On ARM64 CPU, Core prepares a single-threaded slot during a slow request and routes the first completion after timeout to it. Ordinary completions use the multithreaded primary.                               |
| OCR frame (`ocrRecognizeBgra`)                                                            | 30 s in Core; the app waits 2 s longer                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `OCR_TIMEOUT` ends that OCR process; the next frame starts a new one. The third consecutive recognition failure emits an error `capture-status`, and the overlay shows **Translation is interrupted.**                                                                                                                                                                                                                                                                               |
| `ocrInitialize`, `ocrLanguages`                                                           | 5 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Error to the caller; the session does not start OCR.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Recognition pack model transfer (`ocrPackInstall`)                                        | 20 s to connect, 45 s without data, up to 3 attempts, not counting those that added 1/1000 of the file                                                                                                                                                                                                                                                                                                                                                                                  | Resumes from a validated byte offset. Only a complete model with the pinned digest becomes available.                                                                                                                                                                                                                                                                                                                                                                                |
| Inference recovery (`recoverInference`, `ready` retry)                                    | 120 s, serialized                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | New and queued translations are skipped while it runs; failure starts the 30/60/120/300 s retry schedule.                                                                                                                                                                                                                                                                                                                                                                            |
| Core `ready`                                                                              | 110 s in Core                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `READY_TIMEOUT`; the app discards that Core process.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Core `complete`                                                                           | `timeoutMs` 1–90000                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Error reply; the app's own deadline is shorter.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Update metadata check                                                                     | 8 s per source, 18 s overall                                                                                                                                                                                                                                                                                                                                                                                                                                                            | GitHub, then the mirror; the check fails when both do. Download and installation have no such deadline.                                                                                                                                                                                                                                                                                                                                                                              |
| Update package download (`update_download.rs`)                                            | 20 s to connect, 30 s without data; no overall deadline. Gives up after 3 requests in a row that add no bytes, or 12 in all                                                                                                                                                                                                                                                                                                                                                             | A dropped or quiet connection resumes from the last byte with `Range` and `If-Range`; a server that answers with the whole file restarts the count. What arrived stays in memory with its release signature. When GitHub gives up, the bridge goes on at the mirror, and a later try goes on too, if the signature and the size match. The release signature is verified over the whole package before it is kept. A joined package that fails is downloaded again from zero.        |
| Core model download (unreleased)                                                          | 8 s to connect; 20 s without data; no wall-clock limit while bytes arrive; 1 attempt on the first source and 2 on the other, not counting attempts that added at least 1/1000 of the file                                                                                                                                                                                                                                                                                               | Probe pinned Hugging Face and ModelScope sources concurrently (up to 512 KiB and 8 s each). Prefer the mirror if the primary is unavailable or the mirror predicts a finish at least 20% sooner, factoring in each source’s resumable bytes. During the transfer, a 20 s window under 128 KiB/s repeats that comparison with the other source, up to four moves in all. Write one source at a time. Do not combine partials. Verify size and SHA-256 before promoting the candidate. |
| App install transport (unreleased)                                                        | 5 min without transfer for Core advertising install activity; old Core retains its existing 30 min limit                                                                                                                                                                                                                                                                                                                                                                                | Renew only on bytes Core writes or verifies, including optional acceleration. Downloader retries, engine start and the sample translation keep separate bounds. A close of Core output after the app stopped Core reports the timeout or cancellation, not `CORE_STDOUT_EOF`.                                                                                                                                                                                                        |
| Core runtime provisioning                                                                 | Core (unreleased) uses the verified base runtime in its package or in its own program. It never downloads one                                                                                                                                                                                                                                                                                                                                                                           | Setup verifies the runtime archive before extraction. Optional accelerator downloads are unchanged.                                                                                                                                                                                                                                                                                                                                                                                  |
| Healthy empty recognition                                                                 | 15 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The overlay shows **Waiting for subtitles…** until text returns.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Whole-screen scan (`capture_scan.rs`)                                                     | Every 700 ms during an uninterrupted search without an area, 1.5 s after 30 s; finding off or any area ends that search; with areas, one of five bands at a time, a pass over the screen taking 2 s for the first 20 s of the session, then 5 s Once no further area can be found and every found area is at least 60 s old and showed a new line in the last 20 s, a pass takes 12 s; with no room and only the user's areas, no scan runs (`capture_lane/settle.rs::watch`).          | Runs only while the set's `autoFind` is on. A scan reads a downscaled monitor frame (1024–1600 px wide; 1024 px once an area exists) beside the session, and only the parts of a band that changed (`capture_scan_bands.rs`). Time an area waits behind a band is kept out of the pacer.                                                                                                                                                                                             |
| Found area reads no line (`WRONG_GUESS_AFTER`)                                            | 20 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The lane removes the area as a wrong guess; the spot is found again only once text is seen changing there.                                                                                                                                                                                                                                                                                                                                                                           |
| Found area's first line still stands, no new line and no blank moment (`UNCHANGED_AFTER`) | 15 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The lane removes the area as a title, menu or watermark and remembers the lines it read with the spot (up to `GLIMPSES` = 8 spots); the spot is found again when it reads something new. A first line followed by a pause is kept.                                                                                                                                                                                                                                                   |
| Found area goes quiet (`FOUND_QUIET_AFTER`)                                               | 60 s without a new line for a single line that cleared. After two distinct lines, 60 s without readable text or 10 min without a new line, whichever comes first; also 60 s with the same text while the film plays.                                                                                                                                                                                                                                                                    | The lane removes the area unless the user pinned or merged its plate. The 10 min limit bounds how long a static credits card or desktop can hold an area after playback ends. A new line there can bring it back.                                                                                                                                                                                                                                                                    |
| Found area silent while the limit is reached and a subtitle is seen changing elsewhere    | 6 s (`UNPROVEN_GIVES_WAY_AFTER`) if it has shown at most one line, else 15 s (`GIVES_WAY_AFTER`)                                                                                                                                                                                                                                                                                                                                                                                        | The area gives its place to the newly found one.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Drawn area reads no text at all                                                           | 90 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | One `capture-area-suggestion` of kind quiet-area, once; the area is never removed on its own. The only area is left alone while finding is off.                                                                                                                                                                                                                                                                                                                                      |
| The user's only area reads nothing new, finding off (`LOST_AFTER`)                        | 60 s, then a pass over the screen every 5 s for 60 s of play, 12 s after that; none while the film is paused                                                                                                                                                                                                                                                                                                                                                                            | Three different lines at another place make one `capture-area-suggestion` of kind moved-area. The area moves only when the user accepts.                                                                                                                                                                                                                                                                                                                                             |
| Film playing or paused (`capture_motion.rs`)                                              | A look every 1 to 2 s; playing after 4 of the last 6 looks changed, paused after 3 that did not                                                                                                                                                                                                                                                                                                                                                                                         | Decides whether to search for moved subtitles. Time does not pass for a found area while the film is paused, apart from the 10 min limit.                                                                                                                                                                                                                                                                                                                                            |
| Removed spot                                                                              | 60 s, times the number of removals, up to 300 s                                                                                                                                                                                                                                                                                                                                                                                                                                         | The scan does not re-add the spot. A second removal within 300 s emits a repeated-delete suggestion.                                                                                                                                                                                                                                                                                                                                                                                 |
| Display probe                                                                             | every 250 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A changed or lost capture screen stops the session and hides the overlay.                                                                                                                                                                                                                                                                                                                                                                                                            |

Stop waits for the capture task to exit before reporting success. Region
changes and Stop advance generations instead of waiting for in-flight work;
late results from an old generation are discarded in Rust and in the overlay.

## Configuration, storage, and build isolation

| Data                                         | Location                                                                                                                                                                                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings                                     | `%APPDATA%\<identifier>\config.json`, with `config.bak.json` as the last known-good copy. Resolve each destination independently, flush a unique temporary file beside it, then rename it on the same volume. An unresolved link fails closed (`config_store.rs`, `config_save.rs`) |
| My feedback (unreleased)                     | `%APPDATA%\<identifier>\feedback-history.json` (`feedback/history.rs`)                                                                                                                                                                                                              |
| Feedback not yet posted (unreleased)         | `%APPDATA%\<identifier>\feedback-outbox\*.report`, protected for the Windows account (`feedback/outbox.rs`)                                                                                                                                                                         |
| Session logs                                 | `%APPDATA%\<log identifier>\logs\meowcal-sub_<dev                                                                                                                                                                                                                                   | prod>_<date>_<time>_<pid>.log`, one file per launch; `MEOWCAL_LOG_DIR` overrides the folder                                                  |
| Runtime Diagnostics records (unreleased)     | Beside the session logs: `meowcal-sub_<dev                                                                                                                                                                                                                                          | prod>_<date>_<time>_<pid>_s<session>.runtime.json`, one per translation session, never written while logging is Off (`runtime_diagnostics/`) |
| Core engines and models                      | `%LOCALAPPDATA%\Meowcal\Core\sub1\<profile>\<version>\<architecture>`; Store builds use the package `LocalCache` instead                                                                                                                                                            |
| Usage choice and retry metadata (unreleased) | `usage-v2.json`, `usage.lock` and `usage-delivery.lock` in the current application data directory                                                                                                                                                                                   |
| Band diagnostics                             | Only where `MEOWCAL_BAND_LOG` points                                                                                                                                                                                                                                                |

The identifier is `com.meowcal.sub` for direct releases, `com.meowcal.sub.dev`
for development runs that load `src-tauri/tauri.dev.conf.json`,
`com.meowcal.sub.store` for Store builds, and `com.meowcal.sub.store.dev` for
debug Store builds. An identifier ending in `.dev` selects Core's `development`
profile; any other selects `production`. The log identifier comes from
`app_profile.rs` and follows the Rust build profile instead: a release-profile
build writes logs under `com.meowcal.sub` even with the development config.

`log_retention.rs` limits everything the app saves under that folder: session
logs, Runtime Diagnostics records and `logs/verbose`. A background thread sweeps
once at startup and then every 10 minutes, whatever the logging level. After a
long sweep it waits at least 20 times as long as the sweep took. Each sweep
removes items last written more than seven days ago, then the oldest remaining
items until all three kinds fit in 1 GiB together. An evidence record counts as
one item, and an image that later records repeat has the age of its newest
repeat. Between sweeps, the evidence writer fills only what the session files
left of the limit at the last sweep.

A sweep removes only regular files named `meowcal-sub_*.log` or
`meowcal-sub_*.runtime.json` directly in the folder, and evidence records that
hold nothing but the app's own files. It never follows a link. It skips this
process's session log. Windows refuses to delete a session log that another
running copy has open, because each copy opens its log without delete sharing.
Evidence is removed one record at a time under the writer lock. The sweep keeps
the lock between records for up to half a second, then lets a waiting evidence
write go first. If another writer holds the lock for two seconds, or a file is
locked, the item stays for the next sweep. Removal clears the lock's signature,
so every process reads the evidence folder again before it writes.

`runtime_diagnostics.rs` owns the Runtime Diagnostics record of
[ADR-0013](adr/0013-runtime-diagnostics-and-opt-in-usage.md). Its schema is
[`schemas/runtime-diagnostics.v1.schema.json`](schemas/runtime-diagnostics.v1.schema.json);
Meowcal Sub 2 follows the same file. `capture_loop::launch` starts a record for
each session from the reader status, the languages and Core's status. The
pipeline adds events: a translated cue reaches the overlay with its timings and
backend, a stage fails with a support code, and Automatic changes reader. The
latency fields are medians over the last five displayed cues, as the translation
island shows. The latest record always stays in memory, including while logging is Off.
Each displayed translation refreshes the cached Core facts used for the
record, including the CPU lock after inference recovery. Unless logging is
Off, the session queues a snapshot and its own file path at start, at
30-second intervals while displaying cues and at the end. A worker writes in
queue order. Selecting Off drops pending saves and deletes the records of
the running process. Feedback reads the latest record
(`feedback/runtime.rs`), validates it, and offers it as the **Runtime
diagnostics** item. Only while that item is selected does `diagnostics.json` in
the encrypted archive gain a `runtime` key. The public issue never receives it.

`logging_settings.rs` owns the persisted `logging.level` (`off`, `basic`,
`verbose`, default `basic`) and live event filtering. Tauri and HTTP settings
apply it only after a successful save; startup applies it after config load.
Early startup diagnostics use Basic. Environment filters cannot opt into captured
content or override Off. Each event and filename carries the runtime Tauri
identifier's dev/prod label, independent of the build-profile directory choice.

`diagnostic_artifacts.rs` writes opt-in evidence off the async executor, with
the record folders handled in `diagnostic_artifacts_store.rs`, which keeps the
list of records in memory between writes and reads the folder again only when
the writer lock has no complete signature from this process, the folder's modified
time moved, that time is under 50 ms old, or 30 s have passed since the last
full scan. The signature is cleared before changing records and written after
a successful write. Capture
and OCR records share session/capture identifiers; translation records include
those identifiers plus cue ID. It saves original capture PNGs, actual OCR input
PNGs with raw OCR output, and final translation text. It never serializes engine
request headers, credentials, or prompts. Artifacts can contain private screen
content. Feedback can include individual, previewed samples. The writer prunes `logs/verbose` oldest-first
before every write to stay in its part of the shared limit, repeat markers included. A repeat that cannot
fit with its original is not written. When a capture or OCR
frame has the same pixels and size as the last saved image of that kind, the
record skips the PNG and sets `imageUnchanged: true` with `imageRecord` naming
the record folder that holds the image. Deciding this and writing the record
happen under one lock. The image folder keeps a `newest-repeat` file naming
its latest repeat, and pruning removes that folder only together with that
repeat, so no saved repeat names a missing image; if the image is gone when a
frame repeats, even if another process pruned it just before this write took
the OS file lock, the frame is saved again. Record names always sort after
existing records, even if the system clock goes back. An OS file lock
serializes writers in the same directory on blocking worker threads, with a
two-second lock wait limit. Capture, OCR and translation never wait for an
evidence write. Each of the two slots is held until its background write
finishes. If both slots are occupied, the app skips the new evidence record.
Only owned
record directories containing known regular files are pruned. Unexpected files
are preserved and stop the write. Oversized records are skipped. Disabling
Verbose does not delete existing evidence; it expires like the other files.

The app does not rotate the session log in use, so that one file can exceed the
limit until the app closes.

The desktop feedback form previews a local snapshot. The main webview may
submit the snapshot ID and selected material IDs. Rust resolves these IDs
against the frozen preview, writes a ZIP in memory, and encrypts it to the
build's age recipient before sending it to the configured HTTPS origin. The
browser development server does not expose these commands. For v1, public issue metadata
is restricted to category, product version, and report identifier. The receiver
deletes the encrypted archive when its linked issue has been closed for 30 days or
GitHub confirms the issue was deleted. See
[ADR-0008](adr/0008-encrypted-feedback.md) for the reader and transport boundaries.

The v2 receiver accepts reviewed plain text and optional encrypted evidence.
The unreleased v3 receiver accepts reviewed Markdown, public files and an optional
encrypted archive. The ledger binds retries to the metadata and ordered public
file digests. Public file URLs read a separate R2 bucket. The authenticated archive
route reads only the private bucket. Both buckets share the closure-history check and 30-day linked
retention. Unlinked public objects expire after one day unless issue creation
may have succeeded. In that case the ledger reconciles the issue first.
Unlinked private archives retain their 30-day deadline.
See [ADR-0010](adr/0010-markdown-feedback.md) and the
[receiver contract](../services/feedback/README.md#public-reports-unreleased).

The unreleased Markdown composer sends a length-prefixed JSON header and binary file bytes to the main-window Rust command. The native file picker returns only the chosen basename and bounded contents. Public images are decoded and re-encoded locally. Rust validates names, media signatures, sizes, counts and references, then sends public metadata and file bytes followed by an optional age-encrypted ZIP to `POST /v3/reports`. The public encrypted-item count includes each selected diagnostic and each private attachment once. Archive filenames stay inside the ciphertext. The request ID belongs to the content: the composer freezes the reviewed content and keeps one ID per distinct content of a form, so an unchanged retry sends the same ID, raw metadata and ordered public bytes. A changed draft (409) or expired upload (410) gets a fresh request ID on the next attempt. Connections have an 8-second timeout. The total upload deadline allows 40 seconds plus one second for each 64 KiB of payload, rounded up (about 10 minutes for a maximum-size report).

Rust makes one delivery attempt per call and returns a code with the receiver's `Retry-After` seconds. `FEEDBACK_OFFLINE` means that no connection was made. `FEEDBACK_PENDING` means that the receiver may have the report: a timeout, a lost or unreadable reply, a 202, 408 or 5xx. `ui/feedback-delivery.ts` owns the retries. It makes up to eight attempts over about 18 minutes, waits longer if the receiver asks, and stops when a wait would exceed 10 minutes. A 429 is retried only with a `Retry-After`. After one uncertain attempt, only a receipt or a refusal of that report (410 or 413) settles the outcome; every other result stays unconfirmed. `ui/feedback-posting.ts` owns the states between confirmation and receipt.

The main webview holds a report only in memory. Closing the form clears its content unless a confirmed report is on its way. That report goes on without its form (`ui/feedback-dialog.ts`), also while the main window is hidden in the tray, and Rust holds its diagnostics snapshot (`feedback/snapshots.rs`) until the webview drops the report. The app then shows the receipt or the failure as a message; **View** opens that form again with the same request ID. The receiver can still create an issue from an upload that had already arrived.

Before the first upload of a confirmed report, Rust keeps that upload in the outbox (`feedback/outbox.rs`): the payload with its age-encrypted archive, the title and type, and the app and Windows versions that its first try named. Windows Data Protection ties the file to the current account. Rust deletes it when the receiver posts or refuses the report, and when the webview withdraws it: the reporter goes back to the form, cancels the posting or dismisses the failure. The rest expires seven days after the confirmation. On the next start, `ui/feedback-background.ts` lists what a closed app left behind and sends each report again with the same bytes and request ID, so the receiver recognizes an earlier upload. If the receiver has dropped that upload (410), Rust saves a new ID and sends the report once more. A resumed report has no form; its message offers **Open**, **Try again** or **Cancel posting**, and **My feedback** can cancel every report that still waits. If the file cannot be written, the report still goes on while the app runs.

The composer and receiver use [the same Markdown contract](../services/feedback/markdown-contract.mjs) to assemble the complete issue. The composer uses the receiver origin and 32-character placeholder file IDs. Both count Unicode code points after expanding the public links, attachment list and footer. The receiver checks the final body with its assigned IDs before writing any files. The limit is 65,536 code points.

After a valid GitHub issue receipt, Rust records the issue number, submitted public title, type and receipt time. **My feedback** reads the latest 100 records from the app data directory for the current identifier. The main webview can list or remove records over IPC. Rust serializes changes with a local file lock and replaces the JSON atomically on a blocking worker. A missing file starts an empty history. An unreadable or corrupt file stays in place and the app logs the failure. A save failure leaves the GitHub receipt available.

Deploy the schema 5 receiver before distributing a schema 5 client. Released clients keep their existing endpoints.

The unreleased native usage worker (`runtime_diagnostics/usage.rs`) has its
own consent file and no browser send endpoint. `Ledger::asks` decides who still
has the question: Setup (`ui/usage-consent.ts`) asks a profile without an answer,
and Home (`ui/usage-invite.ts`) asks once more, also a profile that an earlier
version recorded as off. Home uses the question up when its card can be read, and
any answer in this version settles it. Showing a question never enables sharing.
Settings → Privacy can change that choice independently of settings
autosave. The worker only
starts for an explicitly authorized stable version and channel. A release
profile alone cannot enable uploads. See the [build and QA controls](../services/feedback/README.md#usage-statistics-unreleased). Store builds additionally require the
[Partner Center disclosure](STORE_DISTRIBUTION.md#partner-center-privacy-disclosure-for-usage-statistics).

The worker uses a single encoder, also exercised in exact-body tests. It reads validated,
unexpired records from the current channel. Only a final saved record from
a permitted process can be enrolled, and its session must have started after
the current sharing period. The local ledger stores hashes of filenames and record
contents. Each session contributes one latency bucket, the first fallback
reason and at most one count per fixed in-session error category.
Preparing a batch freezes the summary ID, a body digest and the eligible record keys. The worker rebuilds the exact bytes from the records. A file lock
and atomic replacement reserve the next 24 hours before a request. On an
uncertain result the same summary can be retried while its records are
available. An attempted summary that can no longer be reconstructed is
retired to avoid counting a possibly accepted session twice. Turning off
sharing invalidates the reservation and preserves local feedback records.
The sender holds a separate per-profile delivery lock while checking the
reservation before and during a request. Opt-out releases the ledger lock
before waiting for the delivery lock so another instance can observe the
revocation and drop the request. Counts already received cannot be recalled.

A session completed while logging is Off is enrolled without a file
(`usage/unsaved.rs`). Its record waits in this process's memory for up to seven
days and joins the next summary with the saved ones, under the same consent
period, encoder and 24-hour limit. The ledger then stores the summary's random ID and
the keys of its saved records, but no digest and nothing about the unsaved ones.
A retry in the same process repeats the exact bytes. After a restart that
summary cannot be rebuilt, so the app retires it with its saved records if it was
attempted. Opting out clears the memory, and another running copy drops its own when
it next sees the changed consent period. A session that ends with logging Off, or still
waits for the writer when logging turns Off, is marked for memory only. It is never
written, even if logging is on again when the worker runs.

In schema 4, the ledger keeps local UTC day/month first-report and error flags rather than an installation identifier. The ledger records the sharing terms of each answer in `agreedTerms` (`TERMS` in `usage/queue.rs`). Consent recorded by an earlier version has none and keeps its scope, schema 2 or 4, until the user chooses Agree on Home (`ui/usage-update.ts`) or turns sharing on again. Terms 1 let a later version announce a change to anonymous statistics on Home before it sends it. That version adds the announcement and its own terms number. The receiver keeps aggregate totals and short-lived per-summary deduplication receipts. Legacy schema 3 membership keys expire under the original retention policy. The user-facing details describe the actual categories and retention without exposing raw summary text.

Schema 5 adds what became of each subtitle line. `SubtitleQueue` (`subtitle_queue/lines.rs`) keeps the last outcome of the lines on screen or waiting,
and counts a line once it has left both. The presenter moves those counts into the
session's record in memory. No translation step waits for them. Feedback reports leave them out. The main window names its theme
with `usage_theme`, because the settings file holds none until the user changes one.
The worker keeps the theme in memory and sends `null` while it has none.

The receiver owns the versioned usage statistics wire format
([ADR-0013](adr/0013-runtime-diagnostics-and-opt-in-usage.md)). It validates
summaries, updates daily counters transactionally with the receipt, and discards
the body. Schemas 1–3 retain acceptance-day behavior; schemas 4 and 5 use the
original UTC report day. The statistics database stores no IP address. Legacy
schema 1/2 counters retain 13 months of data; schema 3 to 5 aggregate archives
retain long-term totals without archival identifiers. Existing schema 3
counting keys expire as before. Exports require their own credential. See the
[schema](../services/feedback/USAGE_SCHEMA.md) and
[operations guide](../services/feedback/README.md#usage-statistics-unreleased).

A start that could not read `config.json` uses the backup, or defaults without
one. `config_store/notice.rs` keeps what happened for that run, and
`get_display_context` hands it to Home as `settingsRecovery`. A normal start and
a first run report `null`. `canRestart` is false in the Store and portable
builds: they leave the process plugin out, but Tauri still injects its page
script, so the page cannot tell. While a settings file exists that could not be read
and nothing stands in for it, the session saves nothing (`Provenance::Undecided`).
A session on the backup of a file it could not open saves nothing either once that
file can be read again. In both cases a failed save on Home offers to reopen the app
instead of **Retry save**, and can be dismissed.

The browser backend reads `%APPDATA%\<log identifier>\config.json` through
`http_config.rs`. `src-tauri/src/bin/subtitle-eval.rs` reads
`%APPDATA%\com.meowcal.sub\config.json` unless `--config` is given.
[`CONTRIBUTING.md`](../CONTRIBUTING.md#build-modes-and-user-data) maps each
development and packaging command to the data it uses.

A renamed setting keeps reading its old name through a serde alias. A choice that
this version does not know, such as one from a newer version, falls back to that
setting's default (`config/known_value.rs`). `config_history_tests.rs` loads the
[settings files of earlier releases](../src-tauri/tests/fixtures/settings/README.md)
and fails when a setting is lost or a new one has no example there.

### One running copy and the tray

`tauri-plugin-single-instance` runs before any other setup. Its lock is a named
mutex made from the Tauri identifier, so each distribution runs once and does not
block another one. A second start asks the first to call `main_window::reveal`
and exits. `reveal` shows, restores and focuses Home, or the setup window until
the first setup ends. The tray uses the same function. The app releases the lock
when it restarts or hands over to the update installer. On a normal exit it does
so after it saves the window geometry and before it stops the engine. The browser
development backend (`--http-only`) takes no lock.

Closing Home hides it. The first close keeps it open and sends `explain-tray`,
which opens the tray explanation in `ui/tray-notice.ts`. `trayExplained` in
`config.json` records it before the message is sent, so a page that does not
answer cannot hold the window open. Only the native side writes this field.

The tray sends **Select Area** and **Settings** to Home as `tray-request`.
`ui/tray-controller.ts` stops a running session, then starts one with a drawn
area. When Home cannot start a session, the controller calls `show_main_window`.

### Interface language

`AppConfig.uiLanguage` stores `system` (the default for old and new profiles),
`en`, or `zh-CN`. It does not change `sourceLanguage` or `targetLanguage`.
`ui_language.rs` resolves the Windows display language through
`GetUserDefaultUILanguage`; `get_system_ui_language` gives webviews the same
result as native window titles, tray items, and dialogs. Browser previews use
the first entry in `navigator.languages`. Every Chinese variant resolves to
Simplified Chinese; all other system languages resolve to English.

`set_ui_language` changes only the language preference through the durable
config transaction. After a successful save, native surfaces update and the
app emits `ui-language-changed` with the stored preference. The browser adapter
uses `POST /api/ui-language` with `{ "language": "system" | "en" | "zh-CN" }`.
Ordinary `save_settings` calls preserve the live language preference, so a stale
setup or overlay snapshot cannot undo a newer language choice. Failed writes
do not publish a saved preference.

The `appearance` preference is persisted by the app in `config.json` through the
`AppConfig` map for unmodelled fields. `src/ui/theme.ts` owns its shape:

- `family` is the theme: `sketch`, `minimal` or `classic`. `mode` is `system`,
  `light` or `dark` for Sketch and Minimal; `theme` is the Classic palette.
- `origin` says how the theme came to be the current one: `default` or `chosen`
  for a new user, `kept`, `switched` or `returned` for an earlier one. `notice`
  is what became of the one-time notice about the new themes: `none`, `shown` or
  `explored`.
- Settings with a `theme` and no `family` come from before 0.20.0 and are read as
  Classic. Settings without an appearance get Classic Midnight if they hold an
  engine, which only an earlier user's do, and Sketch if they don't.

The resolved name (`sketch-dark`, `minimal-light`, `midnight`, …) goes on
`data-theme`, which picks one block of design tokens, and the family goes on
`data-family` for the rules that differ in layout and shape. `appearance-parts.ts`
holds the controls of the Subtitle style page once; `appearance-view.ts` lays them
out for each family. `styles/sketch-controls.css` gives Sketch’s controls the soft
shapes of its Home. The main window emits `ui-appearance-changed`, which the overlay uses
to theme the translation island. The island has one light and one dark look, those of
Porcelain and Midnight, for Sketch and every Classic palette (`island-theme.ts`);
Minimal has an island of its own, whose shapes are in `overlay-minimal.css`.
Subtitle plates use the overlay's style fields, including `textColor` and
`plateOpacity`. `home-art.ts` holds Sketch’s drawings; `home-lines.ts` holds the
example lines of Minimal's Home.

`textColor` keeps the color for a dark plate. `overlay-appearance.js` owns the
offered colors and their darker pairs for a light plate, so `lightBackground`
can change without touching the stored color. A color edited into the file by
hand is kept and drawn on the dark plate. `styles/plate.css` draws the card and
the letters in the overlay and in the Subtitle style preview. It derives an
outline around the letters from `--plate-alpha`: none at 78% and above, solid at
0%. `subtitle-announcer.ts` speaks each new line once through a live region; the
plates repaint on every reread and are not live regions themselves.

The plate uses the committed session target. `ui/subtitle-text.ts` resolves its
catalog tag and script for HTML language, writing direction and Windows font
fallback. The plate clears the target, restores automatic direction and uses
the default font stack between sessions. The Subtitle style preview uses the
same script-specific sizing and placement as the live plate, with the target
in Settings and authored sample dialogue. The island's language names and
controls follow the interface language.

`SettingsWriter` queues settings and language edits separately. Only explicit
Retry repeats unrelated failed writes; their unsaved errors remain visible
after another field saves successfully.

The main window locks profile edits until its initial settings read succeeds.
Retrying a failed read restores the full profile and checks the OCR languages
again. A normal focus refresh reads overlay changes from the other window.
Responses that predate a local edit or a newer refresh cannot replace it.

`src/i18n/index.ts` owns locale resolution, named-parameter formatting, and
subscriptions. `en-zh.json` pairs English source messages with Chinese text;
`overlay-messages.ts` supplies namespaced selector and overlay messages.
`runtime.ts` reads the saved preference, listens for native language events and
system-language changes, and guards startup reads against newer events.
`lit-controller.ts` requests a render when the locale changes; selector and
overlay adapters update their existing controls. Translation text, captured
text, protocol codes, and technical diagnostic details are not translated by
this layer. Language switching does not restart the subtitle session.

The English interface uses **Meowcal Sub** and the Chinese interface uses
**Meowcal Sub · 妙影**. Development windows retain their `Dev` marker. Package
identifiers and storage locations remain independent of the display name.

## Ownership boundaries

| Boundary                     | Current owner                                                                                                                                                                                                                                  | Target owner and rule                                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tauri commands               | `src-tauri/src/commands.rs`                                                                                                                                                                                                                    | Thin adapters only; application services own behavior                                                                                                                                                            |
| Browser routes               | `src-tauri/src/http_server.rs`, `http_port.rs`                                                                                                                                                                                                 | Adapter parity with supported Tauri contracts; explicit `501` for native-only behavior. `http_port.rs` owns the listening port so verification can take a free one instead of requiring 3001                     |
| Application state            | `src-tauri/src/app_state.rs`                                                                                                                                                                                                                   | One owner for shared session state, including the session's `AreaSet` and the region/monitor/DPI invariants; holds the session's `AreaSet`                                                                       |
| App/window lifecycle         | `src-tauri/src/main.rs` (composition root), `window_lifecycle.rs`, `main_window.rs`, `tray.rs`, `app_logging.rs`, `selector_window.rs`, `wizard_window.rs`                                                                                     | One lifecycle service owns restore/show ordering, tray, and shutdown                                                                                                                                             |
| Persisted configuration      | `src-tauri/src/config.rs`, `capture_region.rs`, `settings_service.rs`                                                                                                                                                                          | One versioned config service owns defaults, validation, migration, and writes                                                                                                                                    |
| Capture and OCR              | `capture/`, `capture_areas.rs` and `capture_areas/` (`AreaSet`), `capture_lane.rs`, `capture_scan.rs`, `capture_area_commands.rs`, `ocr/` (product policy), `core/src/ocr/` (native recognition), `ocr_language_packs.rs` (Windows pack setup) | Separate capture/OCR services; pipeline orchestrator owns sequencing                                                                                                                                             |
| Subtitle lifecycle           | `subtitle_queue.rs`, `subtitle_queue/{observation,reread}.rs`, `subtitle_timing.rs`                                                                                                                                                            | One owner for cue identity, FIFO work and readable presentation                                                                                                                                                  |
| Translation eligibility      | `translation_eligibility.rs`                                                                                                                                                                                                                   | One owner for whether the pipeline judges subtitle shape; `ocr::BandFilter` and `ocr_gate` read it, neither decides it                                                                                           |
| Translation                  | `llm/manager.rs` (selection/fallback/name table), `llm/translation_planner.rs` (context-tier progression), `llm/translation_attempt.rs` (attempt/retry state machine)                                                                          | Pipeline service owns attempts and typed outcomes; validators do not own transport                                                                                                                               |
| Translation transport        | `core_client` and `llm/core_translation.rs` (managed HY-MT); `llm/transport_http.rs` (compatibility endpoints)                                                                                                                                 | Namespace discovery, endpoint URL assembly, and GET/POST dispatch with 404 fallback; no retry/context/validation policy                                                                                          |
| Engine runtime               | `core/src/` (manifest/install/process/recovery), `core_client` and `engine_status` (app adapters), `llm/local_engine.rs` (compatibility façade)                                                                                                | Curated engine service owns manifest, install, process, health, repair, rollback; adapters stay thin                                                                                                             |
| Compatibility downloads      | `legacy_translate_locally.rs`                                                                                                                                                                                                                  | Kept outside normal-mode adapters; legacy/developer compatibility only                                                                                                                                           |
| Overlay and selector windows | `overlay/`, `selector_window.rs`, `area_selection.rs`                                                                                                                                                                                          | Tauri owns the native windows; the frontend bridge carries selection and subtitle events.                                                                                                                        |
| In-app update                | `update_check.rs`, `update_handoff.rs`, `update_download.rs`, `update_window_state.rs`, `ui/update-controller.ts`                                                                                                                              | Handoff owns what must stop before the installer runs; the manifest is generated, never hand-written                                                                                                             |
| Main/setup UI                | Lit components and TypeScript controllers                                                                                                                                                                                                      | One reactive snapshot drives Home/setup/settings presentation; bridge adapters stay thin                                                                                                                         |
| Overlay/selector geometry    | `region-geometry.js` (capture-region move/resize, shared), `overlay-geometry.js` (frame DPI tokens, subtitle and toolbar placement), `selector-geometry.js` (selection rectangle, dim segments, persisted payload)                             | One owner per rule, pure and testable without a WebView; no window owns a private copy                                                                                                                           |
| Overlay presentation state   | `overlay-appearance.js` (font/colour/toggle defaults, hydrate and patch), `overlay-timers.js` (named-slot owner for the click-through poll, frame fade, and hide cleanup)                                                                      | One rule per concern; a timer scoped to overlay state is cancelled by the state change, not by the page ending                                                                                                   |
| Subtitle plate               | `scripts/subtitle-pin.ts`, `scripts/subtitle-plate.ts`                                                                                                                                                                                         | Monitor-local placement, no-overlap fallback, pointer interaction and reset tips                                                                                                                                 |
| Overlay capture policy       | `overlay/window_capture.rs`, `overlay/settings.rs`                                                                                                                                                                                             | Window-lifetime Win32 display affinity and the read-only result returned with plate settings                                                                                                                     |
| Overlay/selector UI          | `overlay.js`, `selector.js`, `capture-frames.ts`, `subtitle-plate*.ts`, `plate-placement.ts`, `area-layout.ts`, `island-suggestions.ts`                                                                                                        | DOM and interaction state on top of the geometry and state owners. Commands and events use `TauriBridge`. The adapters use native window and webview APIs for DPI, cursor position, focus, and background color. |

Home and Settings run the same native repair dialog. The session control lock excludes capture startup while a check is running. The app initializes the recognizer selected for the current source language in the OCR process. The translation process checks repairable assets through Core's `checkRepair` method. The initial request uses local files. Downloads require a separate action on the reported findings. Setup continues to own first-install model consent.

The app's own copy of Core is the exception, because no check can run without it. Before it asks Core anything, `core_program.rs` compares `resources/core` with the hashes compiled into the app. If a file is missing or different, it downloads the Core archive named in `config/meowcal-core.lock.json` with the limits of an app update, from GitHub and then from `dl.shanxin.dev/meowcal-sub/core/v<Core version>/`. It accepts only the archive with the pinned SHA-256. The files are unpacked into `resources/core/.repair` and renamed into place, which also works while an old Core still runs; the next start removes what was left there. The app then registers Core with the saved storage choice, so no restart is needed. The download starts only after 256 MiB could be reserved in that folder. A folder that this account cannot change is reported as `CORE_PROGRAM_READ_ONLY`, and the dialog and Setup open the download page. Its `.exe` installer removes an MSI installation first, whatever the version. The same MSI cannot repair itself: Tauri’s template sets `ARPNOREPAIR`, so its maintenance window offers only removal. In a Store package only Windows may change the files, so the app offers Windows Settings for `CORE_PROGRAM_PACKAGED` and other failures of the bundled program. Windows can open either the app’s page or the installed apps list. A try that failed keeps what it downloaded until the app closes. If the new file is gone again at the final check, `CORE_PROGRAM_REMOVED` names security software.

## Shared contracts

Shared contracts have one owner before parallel decomposition begins:

- Engine package metadata: `core/config/engine-manifest.v1.json` is embedded into
  Core and interpreted by `core/src/engine_manifest.rs`. Remote refresh is
  disabled. ADR-0002 defines manifest authenticity; ADR-0004 transfers the
  release and implementation boundary to Core.
- Name table (ADR-0014): with **Keep names consistent** on (`keepNames`, the
  default) and a Chinese and English pair, `names/` finds people, places,
  organizations and named things in each new line with dependency-free rules
  and word lists. `llm/name_rendering.rs` translates each accepted name once,
  inside a carrier sentence such as 「我叫X。」, during a 700 ms quiet window
  after the newest line, and reads the rendering back. A new line cancels a
  rendering in progress, so live translation never waits behind it, and one
  rendering may take at most 8 s. Prompts then carry only
  `X 翻译成 Y` pairs for names in the current line, in HY-MT's terminology
  template, never earlier lines or translations. Optional cloud detection
  (`name_cloud/`, off by default) sends batches of new lines to an
  OpenAI-compatible endpoint with the user's own key from the OS credential
  store; a returned name joins the table only if it appears in the lines that
  were sent, and the local engine still renders and translates it. The table
  lives for one session. While the table is on,
  `llm/context_leakage.rs` keeps up to 12 accepted source/target pairs in
  session memory solely for comparison; targets never enter a prompt or disk.
  If a contextual answer repeats a different source's whole translation,
  `llm/translation_planner.rs` discards it and retries with no context under
  the original deadline, retaining the no-context tier for the session.
  Punctuation and case differences are ignored; unchanged source cues and
  matching fragments inside Unicode words are exempt. CJK answers shorter than
  four characters require a whole-answer match. A scene gap or a region change
  clears comparison history when the next line is recorded; names stay for the
  session. Clearing advances the comparison generation, so an in-flight request from the previous scene cannot
  repopulate history. Even output rejected by the generic validator is
  checked for replay before choosing fallback. Managed contextual length
  rejections retain their raw output and recovery receipt until replay is
  classified. A wrong-language answer gets one immediate retry with an explicit
  target-language instruction and no context, within the original attempt and
  time budgets. Exhausted rejection reports to Core, and stronger corruption
  signals retain immediate recovery. The retry can confirm that two
  different cues legitimately share a translation. This is a replay
  guard, not a semantic detector for paraphrases or previously unseen leakage.
- Configuration: Rust `config` is canonical. Frontend code may present or
  submit settings but cannot invent defaults, migrations, or readiness rules.
  Live read-modify-write saves hold the `AppState.config` lock through the
  durable write and publication, on blocking workers. The settings form, the
  selected area, the last session's areas and a language change on the island use
  `config_save::apply_live`: they stay in effect for this run when the file
  cannot be written. `save_settings`
  then reports `SETTINGS_NOT_SAVED`, Home names the edits that are not in the
  file, and a start goes on. Other saves use `config_save::update_live`, which
  publishes only what was written. Every save writes the whole config, so Home
  drops its reminder when the overlay reports `overlay-edit-saved` or a saved
  language pair. After a pair that was not saved, Home saves the settings again, so
  a second failure names the languages too. Capture state is published before
  releasing the lock so a settings save reads the committed selection.
- Commands and events: Rust payload types are canonical.
  `tauri-bridge.js` is the single frontend transport adapter; `update-sources.js`
  adds its `updates` surface in the main window. A command or event
  change updates Rust, bridge mapping, browser parity or explicit limitation,
  and contract tests in the same pull request.
  `src-tauri/tests/command_contracts.rs` pins command payload shapes from
  outside `src/`, so it keeps passing unchanged while implementations move
  between modules. `get_system_info` is deliberately snake_case there; the rest
  of the surface is camelCase.
- Engine artifact transfer: `core/src/engine_artifact_io/download.rs` owns
  HTTP retry, resume, and API 1 download progress. Its `answer.rs` decides whether
  a response is the requested file before any byte reaches the partial, and `failure.rs` words
  a failure with its source and cause. The artifact kind selects
  transfer timeouts and retry notices. The parent module owns artifact verification and archive
  extraction.
- Engine install state: `core/src/engine_install_transaction.rs` owns the versioned
  active/last-known-good record, candidate promotion, interrupted-install
  recovery, and rollback. `core/src/installer/saved_model.rs` owns what an
  unfinished setup leaves for the next one.
  `core/src/busy_file.rs` waits when another program holds a file. `core/src/engine_preflight.rs` owns Windows, RAM, and storage
  compatibility checks. UI modules never infer readiness from process names,
  ports, or model IDs.
- Engine execution policy: the embedded manifest selects acceleration per
  architecture. Core records the running backend separately from the launch
  policy's layer offload. ARM64 runs the Adreno OpenCL path with full layer offload and
  the KV cache pinned to the CPU (`gpuLayers: 99` + `--no-kv-offload`); x64
  requests Vulkan offload (`gpuLayers: 99`). The pairing is mandatory: on the tested
  llama.cpp b10155 + Qualcomm Adreno/OpenCL driver combination, offloading
  the KV cache to the GPU is associated with permanent hangs after minutes of
  sustained load and multi-second stalls (measured 2026-08-09, issue #60),
  while the KV-on-CPU configuration ran a sustained session without hangs.
  Runtime code cannot replace this evidence-backed policy with a global
  GPU-layer default. The evidence covers one machine, so the ARM64 GPU policy
  is gated (`engine_gpu_gate.rs`) on the validated Adreno X1-85 plus driver
  31.0.148.0, with at least 4 GiB of available memory and of available commit
  at launch. Any other ARM64 GPU or driver, a launch below that headroom, and
  any GPU launch that never becomes healthy or fails the sample translation,
  runs the previous CPU policy instead - translation on CPU beats an unusable
  accelerator. A driver update returns to CPU until new
  sustained evidence deliberately expands the allowlist. Source Core also qualifies
  an installed x64 Vulkan device with the actual GGUF. The single request slot
  serializes subtitle translation.
- Automatic compares CPU, eligible GPU and optional signed Hexagon on authored
  subtitle translations. It persists the choice by model, runtime and device
  fingerprint, which carries over Core updates. Ordinary starts use the cached
  choice and verify worker health.
  During Start, the app forwards calibration progress to Home through
  `engine-ready-progress`. Core reports trial measurements and cache hits on
  stderr, which the app captures in the session log. Compatibility remains CPU-only. The full selection and fallback contract is
  in the [Shared Core guide](../core/README.md#automatic-profile).
- On Windows x64 and ARM64, source Core checks CPU worker health every
  125 ms between one and three seconds into startup. Outside that interval
  checks remain 500 ms apart. Success still requires a sample translation.
  On ARM64, primary CPU and NPU workers default to 48 MiB of historical
  prompt states. Eviction can increase the work needed to translate distant
  repeats. On x64, primary CPU workers shorten idle spinning unless an
  explicit wait setting takes precedence. See the
  [ARM64](evidence/2026-12-17-core-readiness-and-memory.md) and
  [x64](evidence/2026-12-18-nuc-core.md) measurements.
- First setup may provision the optional component on eligible Qualcomm devices.
  Returning users can accept it or skip at Start. Manual download and
  recalibration live in Settings. After either action, `AutomaticProfile` refreshes
  engine status and rereads the profile on failure. It times one sample only
  after a successful manual action with no active session. Start skips this
  sample and keeps optional component failures separate from Start errors.
  Both consumers use the same GGUF, and
  Sub 2 keeps its own BGE process and matching pipeline. The prior NPU path has
  [hardware qualification and native subtitle measurements](evidence/2026-12-05-snapdragon-automatic.md).
- Inference correctness: Core's `inference_health` owns bounded response receipts
  and independent failure evidence; `inference_recovery` owns probing and verified
  CPU fallback. Sub 1 validates raw output before sanitization can hide debris,
  then reports rejection through `core_client_recovery`. That adapter serializes
  recovery, skips stale requests, and retains CPU policy across internal Core
  restarts. Core does not restart a failed engine on its own. While a session
  runs, a subtitle that needs the engine triggers a new `ready` request after
  30, 60, 120, and then every 300 seconds of consecutive failure; a ready
  result resets that schedule. HTTP health alone does not prove translation
  correctness. See [Core's API contract](../core/README.md#inference-recovery).
- Readiness refresh never prepares a busy Core. It retains a previously confirmed
  ready snapshot during translation. Queued and active installation invalidates
  readiness and rejects older status writes. Without confirmed readiness the app
  reports `busy`; the UI follows it with one bounded status recheck at a time.
  When native polls overlap and the latest reports busy,
  a successful older poll can advance the next recheck once the reads
  finish. The UI uses a new reply. It never restores the older snapshot.
  In-flight preparation is shared and cleared on success and failure.
  Confirming a subtitle area in the native app prewarms an installed, stopped
  engine while idle, provided settings have finished saving. Start joins that
  preparation before refreshing readiness. Restored areas and cancelled selectors
  do not trigger prewarming. This moves model loading earlier, including its memory
  use; capture and translation still wait for Start.
  `core_client_idle.rs` releases only the translation process after five quiet
  minutes following Stop, Check & Repair, manual calibration, or accelerator
  download. The interval starts when the last consumer finishes. Start cancels
  the deadline. Prewarming alone does not enable idle release.
  Start waits for pending native status reads before checking readiness.
  When Home regains focus, it skips the engine poll during selector prewarm
  and while Start waits, checks readiness or warms up. If prewarm fails, Home
  shows the error and keeps Start available. An engine already reporting `preparing`
  still transitions to `error` on preparation failure.
- Product version: `src-tauri/tauri.conf.json` is the product version record.
  `package.json` and `src-tauri/Cargo.toml` are synchronized mirrors.
- Update checks: After setup, Home checks eligibility after two seconds and on
  each native `update-check-tick` from `main.rs` (once a minute, including in
  the tray). The first tick after sleep uses wall time. A check that a
  source answered, also a manual one, starts the next 24-hour wait. An automatic
  check that no source answered is tried again after 30 seconds, then 5, 15 and
  60 minutes, and every hour after that until one answers. After sleep the waits
  start over.
  Turning checks off cancels the automatic request and discards late results.
  Checks never replace a live offer, an installation or a failed install.
  A later check that succeeds replaces a failed one.
  `ui/update-memory.ts` keeps only the offered version in WebView local storage
  per channel. The Store reports only availability, so its marker expires when
  the running version changes. About restores a newer offer without a native
  handle. Install joins or starts a live check before handoff.
  `ui/update-controller.ts` owns an 18-second metadata deadline
  and gives each source 8 seconds. The GitHub feed is checked first. When that
  check or the installer download fails, `update_mirror.rs` checks the mirror
  manifest at `dl.shanxin.dev` (written by `mirror-release.yml`), and the bridge
  installs from it only when it offers the same version after a failed download.
  Both feeds carry the same signatures, verified against the same public key.
  `update_check.rs` runs both checks instead of the updater plugin's own command,
  because the plugin closes the windows and gives up the single-instance lock
  before Windows accepts the installer. `update_handoff.rs` hides only the tray
  icon there and shows it again when the installer does not start.
  `update_download.rs` downloads the package instead of the updater plugin,
  which would apply the check's timeout to the whole transfer, and resumes an
  interrupted transfer, also at the other source and at the next try;
  `install_update` runs the installer on the verified bytes `download_update`
  kept. After a failed download, the controller keeps the update and shows
  **Continue download**; a next try starts at the mirror once the mirror has offered
  the update. If nothing arrived, or a source refuses the file, the action is a
  new check instead. A rejected signature discards the package and any saved
  part. If the other source also fails, verification takes precedence over a
  connection error. Settings offers a fresh check. Preparation and installer
  startup retries reuse the release metadata and download verified bytes anew.
  Home marks translation stopped as soon as preparation succeeds. Restart and
  page opening retries repeat only that step.
  Manual checks join an existing automatic check's remaining deadline. Late
  results cannot replace a retry, and unused update resources are closed.
  Download and installation do not use the metadata deadline.
  `update_diagnostics.rs` records source, timing, result, and error category in
  the session log without raw errors or request URLs. Browser mode has no updater;
  `store_updates.rs` checks the installed MSIX through Windows StoreContext
  and opens this app’s Store listing. The same automatic-check preference and
  24-hour gate apply to both channels; Store builds never use the GitHub feed.
  `ui/update-notes.ts` owns the Highlights and Fixes sections in the updater
  feed and the three-item Settings preview. `ui/update-notes-view.ts` renders
  emphasis and code through Lit text bindings, never release-supplied HTML.
  Full notes open the canonical GitHub release for the available version.
- Display state: the pipeline owns translated/source-only/failure semantics.
  The overlay renders the supplied state and cannot relabel OCR as translation.
  `subtitle_activity.rs` owns the 15-second healthy-empty waiting threshold,
  independently of subtitle retirement and repeat reset. Capture or recognition
  failures interrupt an unfinished timer; an existing wait lasts until source
  text returns. `pipeline_status.rs` emits activity and terminal
  session reports; `ui/session-status-controller.ts` filters stale reports and
  preserves actionable interruptions on Home. The translation island also waits
  for the first translated line. Later gaps use the 15-second activity threshold.
  `translation-island.ts` presents preparation, the interactive language pair for 2.4 seconds
  from session start, waiting, controls, interruption and failure. Language changes are available immediately once the native session starts. Only translated lines from the bound session
  contribute to the five-line median of `totalMs`. A local-engine line also
  carries `acceleration` (`cpu`, `gpu` or `npu`) from Core's cached status; the
  island names the latest one beside the median.
- Start preparation: Rust owns the request under `SessionLifecycle.control`.
  Engine maintenance reserves a separate lock so Home can still read session
  state. Maintenance requires idle or failed preparation and inactive capture.
  An update cannot stop the engine during maintenance. From preparation through
  installation, the update excludes new maintenance.
  `prepare_translation(requestId, shortcutMonitor?)` reserves the request before
  waiting for startup settings. Only the current reservation may then show its
  capture region and emit `overlay-preparing`. Home saves settings and warms Core
  outside the lock. When ready, it calls `start_translation(requestId)` directly.
  Start checks that the request still owns the reservation before opening the reader.
  It revalidates the display, consumes the reservation, then publishes
  `overlay-session-started` with the session ID and actual languages before capture.
  The island calls `cancel_translation_preparation(requestId)` directly. Cancel
  interrupts only the matching wait for the reader or graphics device. If Cancel
  takes the reservation first, Rust folds the overlay and publishes
  `translation-preparation-cancelled` for Home. Core can finish warming.
  A lost reservation rejects Start with `{code: "PREPARATION_CANCELLED"}`.
  A changed selection preserves its actionable error. Stop clears the reservation.
  Reloading Home retires an opening or warming request and folds the overlay.
  `fail_translation_preparation(requestId, message)` publishes
  `overlay-preparation-failed` only while that request still owns the slot.
  Rust hides the native overlay immediately if the renderer is stale or failure
  delivery fails. If no outside position fits, the island moves inside the area,
  preferring the upper right and avoiding visible plates. Only the automatic scan
  filters overlay surfaces. An area's own reader can see the island when the
  overlay is included in screen capture. Home retains the failed start separately
  from capture errors.
  `ui/repair-next-step.ts` gives both windows the same localized message and action.
  After exit, the island uses `check-repair-requested` for repair or sends
  `start-recovery-requested` with the request ID for Home to run the matching
  action. Acting on or dismissing the failure on Home folds the overlay through
  `dismiss_preparation_failure(requestId)`. A successful start, successful repair
  or dismissal clears the failure.
  After the overlay WebView reloads, `overlay-ready` requests an `overlay-restored` replay
  of the current region and face under the same lock, including the session ID
  and languages for a running capture. For a current session the snapshot also
  includes an active or failed engine recovery, never `ready`. The island applies
  it after restoring the session and buffered lines, with the usual one-second
  delay for active recovery. A page that already received live visibility
  ignores the redundant replay. Otherwise it paints the latest accepted early
  update after restoring the face. Capture status and interruption arrive independently.
- During a session, `engine-recovery` sends the overlay the session ID and
  `engine_recovering`, `ready`, or `engine_recovery_failed` independently of cues.
  The island waits one second before showing recovery. Success clears the
  notice and failure replaces it with the stopped state. Subtitle expiry is unchanged.
- Running language changes: the compact, waiting, finding and no-area faces expose the two searchable language triggers and the swap button. Lists open from the clicked trigger, without replacing the island. It keeps
  the latest desired pair while one IPC change is pending. Under
  `SessionLifecycle.control`, `change_translation_languages` checks the caller's
  session ID and opens the exact recognizer before stopping capture. After the
  old task exits, it persists both languages under the config lock and announces
  `session-languages-changed` before starting a fresh capture loop on the same
  monitor. The fresh recognizer and scout use the new source language; an empty automatic search starts its 30-second timer again. If the file cannot be written, the event says `saved: false` and the
  translation goes on. The replacement uses the settings captured at Start, changing only
  its language pair. The picker only chooses languages; readers are installed in Settings.
  Update handoff and display queries wait for the lifecycle transition to finish.
  The new ID, translator, queue and context retire earlier lines. Core
  keeps the model loaded. The overlay clears the plate and latency samples;
  Home updates both selects and preserves the live pair on unrelated saves.
  Picker dismissal uses overlay pointer-down, focus loss, Escape or frame fade. The open list is included in capture exclusion surfaces. The island tooltip uses the native cursor sample from hit testing, with a 450 ms dwell; it never takes pointer input and its bounds are reported for capture exclusion.
- Selection confirmation: `area_selection.rs` correlates each Start with an
  explicit selector confirmation or cancellation. `complete_area_selection`
  resolves the pending `request_area_selection` call with its outcome. The
  display-session owner validates and persists the selection. An unchanged
  rectangle confirms normally. Cancellation preserves the committed selection.
  Capture starts only after the selector is hidden and the confirmed selection
  is saved. A standalone selector saves through `set_capture_region` and closes.
  The overlay also uses `set_capture_region` to save frame adjustments.
- Multi-area capture: the decision record is
  [ADR-0015](adr/0015-multi-area-capture.md).
- Display targeting: `capture_target.rs` owns monitor identity, local geometry,
  pending selector tokens and restore validation. `display_monitor.rs` combines
  Tauri physical bounds/DPI with the Windows monitor device interface identity.
  Opening the selector pins the monitor with the largest intersection with Home.
  Selector and overlay coordinates are monitor-local logical pixels. WGC crops
  monitor-local physical pixels; GDI adds the unscaled physical desktop origin.
  Overlay hit tests also add the physical origin after scaling local coordinates.
- When the selected overlay opens, a background task can prepare a D3D11
  device for this Start request. It has no monitor or pixels. Capture still
  waits for the matching Start and rechecks the display after initialization.
- Windows Graphics Capture uses two buffers and requests 50 ms between
  updates on systems that support it. The callback replaces the pending
  frame with the newest one. A reader keeps a handle through the GPU copy.
  The staging texture covers only the selection. Each copy respects the
  mapped row pitch. A moved selection can read another rectangle from the
  same frame on a static desktop. Display closure, a changed display identity
  or a size mismatch invalidates capture.
- Overlay window: a fullscreen WebView2 window without a GDI redirection
  surface (`noRedirectionBitmap`), so the page composites with per-pixel alpha
  and has no window region. It is shown click-through; the overlay's cursor
  poll turns click-through off only while the cursor is over a surface that
  takes the pointer (frame border and handles, toolbar, a subtitle plate's card
  and, while they show, its buttons, session status, open style menu). The capture area inside the frame stays
  click-through.
- Display lifecycle: `display_session.rs` rejects Start after an idle move to a
  different monitor. A running session retains its selected monitor. A 250 ms
  session-scoped probe detects identity/bounds/DPI changes independently of OCR
  and inference; capture also checks the target and native overlay bounds before
  and after each frame. A moved overlay stops capture instead of reading another screen.
  Display loss invalidates in-flight work, stops capture, hides the overlay and
  emits `display-invalidated`. Home localizes the reason. The overlay hides all
  session content and calls `set_display_notice` for the stopped session only.
  It retries placement up to 12 times at 250 ms intervals on the pointer screen
  or the first available screen. The notice closes after 10 seconds or on dismissal.
  **Select area** waits for the native window to hide and the desktop to repaint
  before sending `display-reselect` to Home. The selector then takes its snapshot
  on the screen that showed the notice.
  Reconnection does not restart translation.
  Saved areas require matching screen identity, bounds, DPI and current Home
  monitor; legacy areas restore only on a single-display desktop.
  An app-owned one-second topology watch updates Home after idle hotplug and
  stops at application exit.
  `ui/display-controller.ts` refreshes display context after debounced Home moves
  and handles display-loss notices without probing the translation engine.
  Display context also reports `captureBorder` when Windows draws a capture
  border Meowcal cannot hide (builds before 20348, i.e. Windows 10);
  `ui/capture-border-hint.ts` explains it once during the first running session.
- Subtitle areas: a session's areas live in one `AreaSet`
  (`capture_areas.rs`, `capture_areas/`) in `AppState`, as a `Drawn` or `Found`
  area with a plate id, plus user plate pins. A found `Area` is shown and
  translated from its first line; `AreaSet::snapshot()` returns every area and
  is what the capture loop, the windows and the saved `last_areas` read. The overlay calls
  `get_capture_areas`, and sends every change through `edit_capture_areas`
  (`add`, `adjust`, `redraw`, `remove`, `merge`, `split`, `pin`, `unpin`, `ignoreSpot`,
  `autoFind`), which only the overlay window may call; the command returns the
  new snapshot and emits `capture-areas-changed` to every window. At most 6
  areas exist, finding stops once `auto_area_limit` areas exist, drawn ones
  included (1 to 6, default 2, 0 for no limit). Drawn, moved or resized areas are never removed
  automatically. `capture_lane.rs` holds one lane per area (band filter,
  translator, notices); `capture_lane/settle.rs` decides when an area goes (see
  the timings table); `capture_loop.rs` reads the set on every
  tick and opens or closes lanes to match it. The overlay reports where its
  island and plates sit with `set_overlay_surfaces`. While the overlay is
  visible to capture the scan skips text there and text that matches a recent
  translation (`Shown`); its plates would otherwise be read as subtitles. With
  the overlay excluded from capture neither rule applies. The scan always skips
  text where one of the app's other windows, such as Home, is in front; a
  window behind the video hides nothing. Areas send their updates from their own
  tasks; `PipelineClock::send_update` numbers and emits each one in a single
  step, because the overlay drops an update that arrives after a later one.
- Finding: `capture_scan.rs` reads a downscaled frame of the whole monitor and
  maps lines back to logical pixels. `ocr/scout.rs` follows each block of text
  across scans and proposes a block as an area when its text is replaced at the
  same place, or when it is centred, low on the screen and subtitle-sized.
  `ocr/scout_text.rs` keeps only text written in the source language's script
  (`written_in`). `AreaSet` decides whether a proposal is added (limits,
  overlap with existing areas, dismissed spots). Each lane also drops stray
  characters of another script from a found area. The scout passes each
  candidate's text, a `lively` flag (its text was seen replaced) and a
  `settled` flag to `AreaSet::offer_found(region, text, lively, now)`; a
  found area appears at once. Its lane sends the scan line to the queue once
  as a confirmed cue, followed by every reading from the area.
  A centred line low on the screen is proposed whatever its
  length or height, as long as it has words. In a found area
  `capture_lane/axis.rs` drops lines that stand to one side of the lines on
  the area's centre line, such as credits beside the dialogue. Subtitles are told from titles,
  menus and watermarks by when an area goes, not by a wait before it shows.
  When the lane removes a found area for an unchanged first line it remembers
  the lines it read with the spot (up to `GLIMPSES` = 8 spots); a line new to
  that place brings the area back. `AreaSet::fit_found`
  (`capture_areas/found.rs`, using the rectangle from `ocr/scout_area.rs`)
  resizes a found area to its text: it grows (in `GROW_STEP` steps) as soon as
  text is read partly outside it, and shrinks only once the place has settled
  (at least 3 line changes over at least 30 s) and it would lose
  `SHRINK_STEP` (30%) or more of a side; the line stays on the plate, and an
  area the user touched is never resized. A found area stops above a visible
  taskbar, and text on the Windows taskbar is never taken for a subtitle
  (`capture_shown.rs`, `OwnWindows::shows` / `above_taskbar`). Found
  areas are removed without a prompt. Only a drawn area gets
  `capture-area-suggestion` `quietArea`; `repeatedDelete` follows the user's
  removals. The overlay window gets both, and the island shows them
  through `island-suggestions.ts`, never a dialog. Each suggestion carries the
  session ID so a reused area ID cannot revive an old question. Accepting `repeatedDelete`
  sends `ignoreSpot`, and so does refusing `movedArea`.
  With several areas and finding off, `quietArea` also offers **Redraw**.
- Subtitles that moved: with automatic finding off, the user's only area is
  never asked about. `capture_finder.rs` holds what a session does with a frame
  of the whole monitor. When the area has read nothing new for `LOST_AFTER`
  (`capture_lane/settle.rs::lost`), `capture_motion.rs` compares the brightness
  of a 64 × 36 grid once a second or two, leaving out the areas and Meowcal's
  own windows, and tells a film that plays from one that is paused. The pointer,
  a clock and a player's controls change too little to count, and a cut or a
  covered screen says nothing. Only while the film plays does the ordinary scan
  run for `capture_seek.rs`. It offers a place outside the area, when
  `LINES` different lines were read there, one was seen replacing another and
  they are set as subtitles are (`ocr/scout_area.rs`): around one middle and on
  one row, unlike a list of titles or credits that roll by:
  `capture-area-suggestion` `movedArea`, with the place and whether the area
  ever read a line. The area keeps its frame in view with the island beside it;
  `#area-proposal` marks the corners of the new place and holds the button that
  accepts it. It stays until the user answers, the area reads a subtitle again,
  the area is edited or finding is turned on. **×** sends `ignoreSpot`, so that
  place is not offered again in the session. A place that got no answer is offered
  up to `OFFERS` times (three) until the area moves. `suggest_new_place` (default on, Settings →
  Translation → Finding subtitles → Moved subtitle alerts) turns the looks, the
  scan and the offer off; the session reads it on every tick and takes an open
  offer back with `moved-area-withdrawn`.
  `redraw` takes the area there, keeps its ID and releases its pin. The next
  line uses `plateInitialPosition`.
  A shared plate stays with the other areas.
- Area configuration: `find_subtitles` (default off, Settings → Translation →
  Finding subtitles, Beta) selects the start intent; `autoAreaLimit`
  (`auto_area_limit`, default 2) stops finding once that many areas exist, drawn
  ones included. Two introductions
  (`feature-tour*.ts`) open when they become useful, never by themselves before
  the first translated line. `SessionStatusController` records that line, a
  `translation-update` whose `displayState` is `translated`, in WebView local
  storage under `meowcal.translatedOnce.v1`. An idle Home offers the areas tour and then the finding tour on separate app
  starts. `prompt-turn.ts` arbitrates unsolicited prompts in this order: usage
  statistics, areas tour, finding tour, theme notice, news about the shared statistics. It waits for the usage
  question status and permits at most one kind per run. Choosing More features
  on the last step opens Settings → Help and records
  `meowcal.featureGuidesOpened.v1`; later tours and theme notices do not open
  unsolicited, but the optional statistics question is unaffected. Choosing automatic finding on Home for the first time
  opens the one about finding earlier; later the menu switches it at once, and
  the link in Classic goes to the setting. Each
  opens once and is remembered in WebView local storage under
  `meowcal.featureTour.findSubtitles.v1` and
  `meowcal.featureTour.subtitleAreas.v1`. Settings → Help (`help-view.ts`) lists the tours and themes; it opens either
  tour again through a `show-tour` event or the theme settings through
  `show-themes`. New users who have not chosen a theme receive the theme
  notice once after both tours. Their pictures are
  drawn in CSS
  (`feature-tour-scenes.css`, `feature-tour-areas.css`) and stand still under
  reduced motion.
  `last_areas` (`saved_areas.rs`) stores the monitor, the areas with their plate
  ids and the plate pins when a session ends; it is written only when the
  session had at least one area, and a `last` start restores it when its monitor
  is still present. `overlay.plateInitialPosition` is `below` (default), `above` or
  `cover`.
- Area overlay modules: `capture-frames.ts` draws a frame per area with resize
  handles and a remove control, and the drawing layer for **Add a subtitle area**.
  The frames of drawn areas, the main one (the lowest, which the island follows)
  included, show when the pointer is near; found areas' frames stay hidden, and
  take no clicks, until the island's areas button shows them all or the pointer is
  on their plate. A plate is a card as wide as its text inside a click-through box
  as wide as its area; it shows only with a line, and its buttons sit above the
  card's corner so showing them never moves the text;
  the backend snapshot is the truth and a failed edit returns the frames to it.
  `subtitle-plate.ts`, `subtitle-plate-view.ts` and `subtitle-plate-gestures.ts`
  draw one plate per plate id, stack the lines of merged areas, and turn drags
  (with a line above the plate saying what release does) and buttons into `merge`, `split`, `pin` and `unpin` edits. `area-layout.ts`
  owns plate groups, the initial placement and the drop target for a merge;
  `plate-placement.ts` places each plate: a pinned plate where the user put it,
  otherwise per `plateInitialPosition`. A shown plate stays on its side of the
  area until it no longer fits there, another plate or area is in the way, the
  area moves off its old place, or the subtitle style changes. `cover` applies only when the overlay is
  excluded from capture; otherwise it uses `below`, and an unexcluded overlay
  keeps plates out of every area's crop.

- Subtitle position: `overlay.subtitlePlate` contains `pin` (null or logical
  `x`, `y` and a `CaptureMonitor`). `overlay/settings.rs` restores pins through
  `CaptureMonitor::is_present` against the selected screen. Old settings
  default to automatic placement. The double-click reset tip is not persisted:
  the overlay counts it per app run in WebView `sessionStorage`, which survives
  the liveness recovery reload (the first two button resets, unless a
  double-click reset happened in that run; `afterReset` in
  `subtitle-pin.ts`). Overlay edits use
  field-scoped `save_settings` writes under the live config lock. Home lists its
  edited controls in `editedOverlayFields` and previews only the fields it changed.
  The settings service keeps the live values for untouched controls, the pin,
  and the engine registration written by setup. The setup wizard reads the
  profile for its sample translation. The overlay reads its bound monitor
  and validated preferences together with `get_subtitle_plate`. Home reads the
  persisted `lastCaptureMonitor` through `get_settings`.
- Tauri builds the hidden overlay window before its app setup callback runs on
  the window thread. Setup sets `WDA_EXCLUDEFROMCAPTURE` before its first show.
  At the next translation start, the persisted `overlay.showInScreenCapture`
  preference can select `WDA_NONE` instead. The default is off. This applies to
  the entire overlay: the subtitle plate, frame and translation island.
  The selector can persist this field alone through the overlay edit path when
  it predicts there is no outside position. A successful edit updates Home.
- `get_subtitle_plate` returns the read-only `captureExcluded` result alongside
  the monitor and preferences. When the overlay is not excluded, the plate
  stays outside every area's crop. During capture-frame
  edits it clears both the preview and the last committed crop, using
  device-pixel rounding and one pixel of clearance. If no space fits, the
  plate stays hidden until space becomes available. An excluded overlay can
  place the unpinned plate inside the bottom of the selection when no outside
  position fits. The saved visibility preference alone never permits overlap.
- Overlay liveness: `overlay-ready` and `overlay-heartbeat` are emitted by the
  overlay frontend and owned by `overlay/liveness.rs`, which distinguishes a
  live native window from a renderer still consuming events. A stale renderer
  is recovered exactly once per show (one WebView reload, bounded wait); the
  window is made click-through before every show, so a wedged renderer cannot
  take the viewer's clicks.
- Subtitle languages: after the pinned Core advertises `languageCatalog`,
  `language_catalog.rs` reads `languages {}` on the OCR connection and caches
  the language facts for the app process. Model installs use the translation
  connection. Home requests the catalog in the background and shows stored
  tags if Core is unavailable. Picker reads refresh pack sizes and installed
  state from Core. Session startup verifies the actual reader with Core.
- Automatic tries the source’s readers in catalog order. A pack sends its ID
  as `recognizer` on initialization and every frame. If Core rejects the
  files or fails to initialize a reader, the session tries the remaining
  readers. The actual reader and the first failure code travel with the
  session snapshot. If Core reopens a reader between frames, a later switch
  emits `session-reader-changed`. Compatibility uses Windows and CPU.
  Explicit Advanced choices stay on the selected engine. Windows English and
  Simplified Chinese remain manual choices after their failed Automatic gate.
- An absent saved OCR choice reports origin `unknown`. An untouched first-run
  choice reports `default`, and a profile or Advanced edit reports `user`.
  An explicit pack install uses a separate Core connection so the download can
  run during fallback capture. Home remembers dismissed hints per canonical tag
  under `meowcal.readerHint.<tag>` in WebView local storage.
- `get_subtitle_languages` and the browser's `GET /api/subtitle-languages`
  expose these facts to `src/ui/languages.ts`. The target picker uses the translation
  flag and excludes Kazakh and Mongolian until HY-MT reliably produces Cyrillic.
  Start accepts both tags in saved settings. The eight released choices keep their
  order and stored region tags. A read resolves aliases
  without saving settings. Both prompt templates use the resolved target's
  Core prompt name. Chinese or Cantonese on either side selects the Chinese
  template. A wrong-language retry clears context. For Traditional Chinese, the
  retry uses the Chinese prompt name and explicitly asks for traditional characters.
  Other retries use the target’s English prompt name.
  Output checks use the target script and a source-relative length budget. Only
  subtitle-shaped cues have an absolute limit of 240 Unicode scalar values.
  A translation may keep Latin brands, names and acronyms beside target-script
  text, or be a short Latin name lifted from a longer cue; the whole cue copied
  back, or a third script outweighing the target's, is the wrong language.
  Language names come from the WebView's locale data; where it has no Chinese
  name (Tibetan), the Chinese UI uses the catalog's Chinese name.
- Home and the island share a searchable language picker. Each side stores up to
  five recently chosen canonical tags in WebView local storage under
  `meowcal.recentLanguages.source` or `meowcal.recentLanguages.target`. The
  picker intersects that history with the current choices when it opens.
- The source list and Swap use languages with a shipping or admitted reader. A target needs translation support. Home checks the
  selected reader's installation to choose between Install and Start. The island
  picker lists every such language and installs nothing: Settings → Engine →
  Recognition languages owns installation. Windows OCR availability
  and initialization use the reader's own Windows tag. The elevated Windows pack
  installer checks its own allowlist.
- Pipeline ordering: `pipeline_session.rs` owns monotonic session/capture IDs.
  Region changes and stop requests invalidate in-flight work; Rust and frontend
  consumers reject stale results. Completed frames log privacy-safe
  capture/OCR/model/overlay/total timings without subtitle text.
- Session teardown: `session_lifecycle.rs` serializes Start and Stop through
  capture-task cleanup and overlay hiding. OCR waits observe Stop. A successful
  Stop means the old capture task has exited; bounded teardown failure keeps
  Stop retryable and cannot authorize a second running capture session.
- Overlay exit: `overlay/commands.rs::exit_translation` awaits that Stop, then
  `window_lifecycle.rs` emits `translation-exited`. A plain exit holds the
  native hide for `OVERLAY_FAREWELL_GRACE` while `island-farewell.ts` plays the
  island's goodbye, and leaves the main window where it was; Exit to Home after
  a failure folds normally and restores and focuses the main window. The main
  controller consumes `translation-exited` to mark the session stopped, and
  switches to Home only when its `returnHome` payload is set by Exit to Home;
  browser mode returns `501`. `overlay-island.js` owns control visibility,
  pending/error presentation, and DOM wiring over the shared geometry rules.
- Overlay keyboard input: `overlay/window_focus.rs` keeps the overlay a native
  tool window through Tao's style updates. Windows omits it from the taskbar,
  Task View, and Alt+Tab. Tao suppresses activation during show and cursor-style
  changes. After each operation, an explicit click can focus the island
  for keyboard input.
  Native close requests invoke the same guarded exit action, preserving the
  overlay renderer for the next session.
- Global translation shortcuts: the Home HWND owns both registrations and
  releases them on destruction. Startup and enable register each key independently.
  Home checks the registration ID and chord and advertises only active keys.
  Edits and restores reserve new keys before saving and release the old keys
  only after a successful write. Other settings cannot overwrite the pair.
  New configurations default to Ctrl+Alt+R and Ctrl+Alt+T. Saved bindings
  and the enable switch are preserved.
  Shortcut events reuse the same Home selection and readiness controller but
  resolve and validate the display under the pointer, not the Home window.
  While a session runs, the saved-area shortcut invokes Home's stop action and
  is ignored while stopping. While the overlay shows a preparation or a live
  session, the hotkey handler activates the overlay for Select and sends it
  `translation-shortcut-invoked` with `focus`. Home gets `select` instead when the
  overlay is hidden, also during the cleanup after a lost display, and when it shows a
  failed start, an ended session or the display notice. Both windows receive either
  payload and ignore the other's. The island takes focus first, then the plates.
  Esc outside a panel or leaving the session emits `overlay-return-focus`.
  `overlay/keyboard.rs` restores the previous window only while the overlay
  remains foreground and the window still belongs to the same process and thread.
  Deactivation clears the saved window.
- Subtitle evaluation: `subtitle_eval.rs` and
  `evals/subtitle-eval-v1.json` own the deterministic validator contract and
  opt-in live engine gate. Reports exclude source and translated text while
  recording architecture, engine/model identity, output shape, decisions, and
  latency.
- Frontend rendering: [ADR-0003](adr/0003-incremental-lit-frontend.md) owns
  Vite, TypeScript, and Lit for migrated main/setup surfaces.
  `app-controller.ts` owns their asynchronous UI snapshot;
  components render it and dispatch intent. Overlay and selector keep their own
  owners: #34 closed after establishing the geometry, appearance, and timer
  owners listed above, and deliberately left `overlay.js` and `selector.js` as
  adapters rather than migrating them to Lit.

## Subtitle admission and presentation

`ocr/band_cue.rs` confirms text changes against a fixed content anchor.
Band stability uses monotonic capture times, so uneven OCR completion cannot
expire an otherwise consecutive pair of source images.
Spatial scatter rejects wandering scene text. Scatter is judged over the last 15 seconds of a band, and
over at least its last eight readings, while turnover keeps the 90-second
window. Stray scene text read on the dialogue row stops muting it soon after
the strays disappear, and scene text seen only now and then still scatters.

`ocr/band_standing.rs` separates measuring the row from removing words.
When a steady label reappears elsewhere on the row and different lines have
replaced each other in the same spot beside it, the tracker can measure the
dialogue without the label. A score that only changes its number does not
show that turnover. `ocr/band_window.rs` leaves the label out of the recorded
positions at both places, even after the tracker forgets it. The row passes
the position check if either the whole row or the dialogue holds its place.

A label the size of dialogue stays in the text until it has been read for
20 seconds in one place beside at least four different lines. Three missed
readings break an unproven run. A proven sign is remembered for 15 seconds
from its last sighting, matching the window used to judge recent movement.
If its old spot clears, matching text of similar size can move on the same
row outside the known dialogue positions. After a sign is proven, the tracker
remembers where it saw confirmed dialogue beside it for 15 seconds.
One misread letter is allowed when matching a move. A move alone never proves a sign.
Text much smaller than the dialogue is left out by the reader while a line
shows, so it is proven by three lines and four readings alone between them.
Different words confirmed in the same place end the proof.
`ocr/band_cue.rs` handles text on a row of its own.
Standing text is also left out of a reading that is only compared with the
active cue, so a line paused beside a sign keeps its translation.
Confirmed dialogue is not rejected for changing rapidly or for changing a
number. Two identical changed
readings also release a static anchor after a pause; a single changed reading
retains it.
Pure numeric readings remain untranslatable.
Rapid names in credit sequences are translated too. The raw turnover
categories remain diagnostics only.
Single Chinese characters pass the text gate. `Translate any text` remains an
Advanced option for menus and pages; it bypasses subtitle-shape rules while
retaining stable cue confirmation and FIFO ordering.

### Cue identity and FIFO lifecycle

`subtitle_queue.rs` and its `observation` and `reread` modules own one identity
per subtitle from stable OCR through translation and display.

- **Identity key.** Whitespace is collapsed, case is ignored, trailing sentence
  punctuation is removed, curly apostrophes become `'`, and 净/凈/淨 count as one
  character. Digits, word boundaries and every other CJK character change
  remain significant.
- **Rereading.** `subtitle_queue/reread.rs` decides whether a reading with
  another key is still the active cue. It is when only spacing or sentence
  punctuation differs. A gap between digits, a point, comma or colon right
  before a digit, and a mark that ends a clause of up to five characters
  (`No, more`) still make another line. A reading whose only new words are
  garbled ones that resemble the words they stand for, with at least 75% of the
  whole line in common, replaces the active cue only after such readings have
  gone on for one second. After the initial handover, any other difference,
  including a shorter reading, is a new line.
- **Enqueue.** The first scan line needs no second reading. At handover only,
  one digit in place of a letter inside an otherwise identical English word
  (such as `wou1d` for `would`) counts as the same line. Other new keys need
  two matching readings at most two seconds apart. The second must be eligible.
  The cue is enqueued with its first reading's capture time and text
  of the confirming reading. A single changed reading cannot replace the
  active cue.
- **Pause deduplication.** Readings that match the active cue only refresh it.
  A paused video therefore keeps one cue and creates no new work, even after
  that cue's translation has left the queue. Ineligible readings can keep the
  active cue alive but cannot create a cue.
- **Completed lines.** A new key that contains the active cue's key, first read
  within two seconds of that cue's first reading, completes it: a subtitle
  fading in, or its second line arriving late. A Latin word that only grew
  (`can` to `can't`) is a new line. A partial cue that has not started
  translating is dropped; one already translating is never shown; one already
  shown is replaced as soon as the full line is translated, without waiting for
  its reading time.
- **Cue end.** A confirmed new cue ends the previous cue at the new cue's first
  reading. Empty readings end it after a quiet period of twice the starting
  sampling period, bounded to 250–900 ms, measured on capture times. OCR
  processing time does not count as empty time. When the same text returns
  after its cue ended, it is a new cue and is translated again; identical lines
  with no empty gap between them stay one cue.
- **Dequeue.** One worker takes the oldest cue without a result. Each attempt
  is bounded by the translation deadline (`pipeline_deadline.rs`): five seconds
  on GPU or NPU, the configured engine timeout on CPU.
  A translated result is shown; a source-only, stopped, or no-text result
  clears the display; other states keep the current line.
- **Held-cue retry.** When the active cue's result was engine warming, engine
  slow, or a recoverable engine or transport failure, the cue is enqueued again
  with its accepted text once 2.5 seconds have passed, provided its source is
  still on screen and the cue is not already queued. Deterministic output rejection is not retried.
- **Invalidation.** A region change resets the queue and advances its
  generation, so late results from older work are dropped. Stop and display
  loss end the session and discard all queued work.
- **Exceptional skipping.** Ordinary backlog is kept and measured. Only a
  severe stall, 32 queued cues or a 15-second-old queue head, drops every
  queued cue except the cue still on screen, counts them as skipped, logs
  `Subtitle queue recovered from a severe stall`, and clears the display.
- **Metrics.** Every five seconds the display loop logs depth, oldest age,
  enqueued, completed, displayed and skipped counts, and input and output
  rates. Depth above three or an oldest age above three seconds is logged as
  falling throughput.

### Display duration

`subtitle_timing.rs` decides how long a translated line stays before the next
completed cue may replace it. Reading time starts when the translation becomes
visible, so a late result still gets time on screen.

- The source budget is the cue's on-screen duration minus one measured sampling
  interval, bounded to 350–4000 ms. The subtracted interval absorbs the
  uncertainty of a sampled end time.
- The reading estimate is 400 ms plus 35 ms per non-CJK character and 70 ms per
  CJK character, bounded to 600–3500 ms.
- The minimum is 250 ms plus 25 ms per non-CJK and 50 ms per CJK character,
  bounded to 350–1200 ms and never above the source budget.
- The hold is the larger of the source duration and the reading estimate, minus
  the display delay, bounded by that minimum and the source budget.

Because the source budget caps every hold, long translations cannot build a
growing display backlog when inference keeps up. While the source is still on
screen its duration keeps growing, so a paused line stays visible. After the
source ends, the line clears once it has been readable and nothing is queued.
A queued successor that is still translating keeps the previous line for up
to four seconds after that line's source ended, instead of inserting a blank.
Text replacement has no per-cue slide animation.

### Adaptive sampling

`pipeline_pacing.rs` calibrates the capture period for each session. The
starting period is the configured `captureIntervalMs` (250 ms by default; no UI
control exposes it). A new
`Pacer` starts with every translation session; region changes do not reset it.

- **Observation window.** Each successful capture and OCR pass records its
  capture-plus-OCR time. The window keeps the latest 24 samples and makes no
  adjustment before 12 samples exist, so start-up and one slow frame do not
  change the period.
- **Target.** Twice the window's 90th-percentile cost, bounded below by half
  the configured interval (never under 60 ms) and above by the configured
  interval. The calibrated period never exceeds the configured interval; only
  work that overruns the period makes sampling slower.
- **Step.** Each sample moves the period toward the target by at most one
  eighth of the current period.
- **Confirmation.** When the band filter first holds a plausible new line
  for a second reading, the next check can use the minimum interval. A run
  of unconfirmed text gets only one such check. During a blank, the loop
  spaces the remaining checks across the active cue's quiet interval,
  within the same bounds. Neither hint changes the calibrated period.
  Only observed frames can confirm text or retire a cue.
- **Over budget.** When a frame's work exceeds the period, the next capture
  starts immediately. Recognition overruns already slow sampling, so no extra
  pacing penalty is added. Failed captures and OCR errors wait out the current
  period and add no sample.
- **Measured interval.** Each cue carries the actual time since the previous
  successful capture, including overruns and outages. The display duration
  uses that interval for the sampled-end reserve, and stage logs report it.

The queue's quiet period is fixed from the starting period when the session
begins. Sampling never pauses for the queue: capture and OCR continue while a
cue waits for translation or display, which is how a paused cue stays active
and a new cue can be confirmed during inference. A period change is logged as
`pipeline_sampling_calibrated` at debug level.

Band diagnostics omit screen text. `MEOWCAL_BAND_LOG` enables local JSONL;
`MEOWCAL_BAND_LOG_TEXT=1` additionally includes OCR text for replay. Keep those
files private. Stage logs and character counts cannot establish real-media
ground truth. `evals/realtime-subtitles/run.ps1` compares the queue with the
pre-FIFO policies under deterministic timing; native gates verify the full path.

## Dependency direction

Native and HTTP adapters depend on application services; services depend on
domain contracts; platform and runtime implementations satisfy those
contracts. Domain code must not depend on Tauri window objects, DOM objects, or
HTTP route types. Frontend state/presentation helpers must not invoke the
backend directly.

Long-running work has explicit ownership and cancellation. Child processes are
identified by exact handles/PIDs and only app-owned or explicitly adopted
processes may be stopped. Blocking disk, hash, process, and Windows operations
must not stall UI or async executor threads.

## Staged decomposition ownership

The maintainability epic deliberately assigns non-overlapping production areas:

- #31: `commands.rs`, generic lifecycle/window/config services, generic IPC
  adapters, and support diagnostics.
- #32: engine install/runtime, transport, prompt/response, validation/retry,
  context, pipeline, and translation diagnostics.
- #33: main/setup frontend, OCR/engine readiness presentation, session controls,
  settings adapters, and developer diagnostics.
- #34: overlay/selector state, geometry, interactions, event adapters, and
  cleanup ownership.

Each lane may update shared contract tests and normative documentation, but it
must not redefine another lane's state machine. A required shared-contract
change is reviewed first or delivered as a separate prerequisite.

## Change rules

- Structural pull requests preserve visible behavior. A visible fix receives a
  separate scope and fresh manual Windows validation.
- New production files stay within the reviewed ceiling in
  `config/maintainability-baseline.json`.
- Existing hotspots may shrink, but cannot grow beyond their recorded ceiling.
- Cross-cutting product decisions require an ADR; routine implementation detail
  belongs here or beside the owning module.
- The authoritative verifier and maintainability baseline must change in the
  same pull request as any approved contract or threshold change.

See `docs/MAINTAINABILITY_BASELINE.md` for measured ceilings, coverage scope,
ratchet behavior, and update procedure.
