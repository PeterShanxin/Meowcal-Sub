# Meowcal Core

Independent Windows runtime for Meowcal Sub and Meowcal Sub 2. Core owns OCR,
by Windows OCR or the embedded PP-OCRv6 models, and the managed HY-MT engine. It
does not depend on Tauri or either application executable. Source is licensed
under AGPL-3.0-only; upstream runtime and model licenses remain separate. The
executable embeds PP-OCRv6 and the optional PP-OCRv5 pack dictionaries under
the Apache License 2.0. The archive's `LICENSE` file carries that license and
the notices for the embedded models and recognition packs after Core's own
([`licenses/paddleocr`](../licenses/paddleocr/)).

## Build and verify

From the repository root on Windows with Rust and the MSVC toolchain:

```powershell
cargo test --manifest-path core/Cargo.toml --locked
cargo clippy --manifest-path core/Cargo.toml --locked --all-targets -- -D warnings
.\scripts\build-core.ps1 -Architecture auto
.\scripts\package-core.ps1 -Architecture arm64 -OutputDirectory core/dist
```

On a local ARM64 host, set `CARGO_BUILD_JOBS=1` before a cold direct Cargo build.
The build script applies that default. Core builds without application assets or
Node dependencies. Release packaging builds x64 and ARM64 separately.

The first-setup fault drill runs the real Core process against a local download
server that fails on script, on Windows and Linux:

```powershell
cargo test --manifest-path core/Cargo.toml --locked --features setup-drill --test setup_drill
```

The `setup-drill` feature lets the drill replace the engine manifest with small
files and shortens the network and engine start limits to a tenth. Never enable
it in a package. Add a scenario under `core/tests/setup_drill/` for each new way
that first setup can fail.

Unreleased: `build-core.ps1` and release packages embed only their architecture’s
pinned base llama.cpp archive. Packaging checks its size and SHA-256 before
building, then compares the executable’s reported embedded hash to the manifest.
Setup verifies the archive again before extracting it. A plain `cargo build` has
no translation runtime, and its setup stops with `CORE_ASSETS_UNVERIFIED`. The
model and optional Snapdragon files are not bundled.

Unreleased: the archive is not the upstream one. llama.cpp b10155 carries
Microsoft's `libomp140.<architecture>.dll` from `debug_nonredist`, which Microsoft
does not allow others to redistribute. `scripts/core-runtime-bundle.ps1` downloads
the two archives pinned in `config/runtime-sources.v1.json`, stores LLVM's
`libomp.dll` under the name that the engine imports, and copies every other byte.
The result must match the hash in `config/engine-manifest.v1.json`, and an OpenMP
library other than the pinned LLVM build stops packaging. To change either
download, run the script, then update that hash and `config/packaged-runtimes.v1.json`.

## API 1

Run `meowcal-core.exe` with inherited stdin/stdout pipes. Messages are UTF-8 JSON
objects terminated by a newline, with binary bodies for OCR requests. Only one
request may be outstanding. Logs never share stdout with protocol frames.
Core stderr includes native runtime diagnostics and GPU fallback warnings;
consumers must drain it continuously with bounded storage. Runtime diagnostics
must not be parsed as API responses.

The first request pins the exact Core version `X.Y.Z` and the client profile:

```json
{
  "id": 1,
  "api": 1,
  "method": "hello",
  "params": { "client": "sub2", "profile": "production", "expectedVersion": "X.Y.Z" }
}
```

Optional `storageRoot` is an absolute storage base. Core appends client, profile,
version, and architecture. Optional `legacyRoots` lists up to eight absolute
import roots. Neither field authorizes running an arbitrary executable or changing artifact
metadata.

Replies are `{"id":1,"result":{...}}` or
`{"id":1,"error":{"code":"...","message":"..."}}`. Install progress uses
`{"id":1,"event":"progress","message":"..."}` before the final reply. HY-MT reports model bytes as label and percentage
(`Model: 42%`) and adds ` (ETA: 168s)` once it has a throughput sample.
Unreleased: large model downloads append ` [bytes:123456]` with the saved
byte count. Core advertises `installTransferActivity` and emits
`CORE_INSTALL_BYTES: 1024` only after writing or verifying data, including
optional acceleration files. Consumers use these frames to renew the install
inactivity budget, not as UI copy.
Core 0.3.9 and earlier report `Runtime: 42%` for a downloaded runtime archive. Optional acceleration files report
`Acceleration 2/3: 42%` with the same optional ETA suffix as the model.
The sample uses only bytes written during the current uninterrupted transfer.
`Model download waiting for data.`, `Model download reconnecting.`,
`Model download trying another source.` (unreleased), and
`Verifying the HY-MT model...` replace download progress during those stages.
Optional acceleration uses `Acceleration download waiting for data.` and
`Acceleration download reconnecting.` without a part number.
The API 1 status field `acceleration` reports `cpu`, `gpu`, or `npu` for
the running translation worker. It is `null` when Core has no running worker.
Unreleased: the status field `downloads` says what `install` would fetch, from
the shipped manifest, so a first-run screen can list sizes before downloading:
`modelBytes`; `runtimeBundled` and `runtimeBytes` (always `null`: Core brings its
runtime); `verified` (the installed state); and `accelerationBytes`, the
Snapdragon runtime bytes `install` adds (`0` when already installed, `null`
where it is skipped: no qualified NPU, or CPU-only mode). Older Cores omit it.
Consumers verify version, API, required capabilities, IDs, and reply shape.

| Method             | Parameters                                                                                            | Result                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `hello`            | Client, profile, expected version, optional storage/import roots                                      | Version, API, capabilities, model, storage root                                            |
| `status`           | `{}`                                                                                                  | Installed/ready state and installation paths; no installation or launch                    |
| `checkRepair` | `requireTranslation`, `allowDownload` (booleans) | Checks the translation files, installed accelerator and worker. The `translation` and `acceleration` findings report `healthy`, `restored`, `notInstalled`, `needsDownload`, or `failed` with `detail`. The separate `recognitionPacks` array reports each installed pack. |
| `install`          | `{}`                                                                                                  | Verified installation state; progress frames precede the result                            |
| `ready`            | `{}`                                                                                                  | Ready state after verified launch; may import matching local artifacts without downloading |
| `complete`         | `request`: bounded chat-completion payload; `timeoutMs`: 1–90000                                      | Chat-completion response from the owned HY-MT runtime                                      |
| `recoverInference` | `receipt`: returned inference receipt; `reason`: output rejection code                                | Validated readiness after a bounded check or CPU recovery                                  |
| `languages` | `{}` | The catalog's `version`, `languages` and `packs` (see [Language catalog](#language-catalog)) |
| `ocrPackInstall` | `id` | Installs a verified recognizer. Progress frames precede the empty result object. |
| `ocrPackRemove` | `id` | Removes the pack from this partition. Returns an empty result object. |
| `ocrLanguages`     | `{}`                                                                                                  | Installed Windows OCR language tags                                                        |
| `ocrInitialize`    | Optional `engine`, `language`, `maxThreads` and `recognizer` | Resolved OCR language; null for PP-OCRv6 |
| `ocrRecognizeBgra` | `width`, `height`, `stride`, `timeoutMs`; optional `engine`, `language`, `maxThreads`, `recognizer`, `subtitleArea`; raw BGRA body | Raw text, lines, line boxes, frame width |
| `shutdown`         | `{}`                                                                                                  | Acknowledgement, then process exit                                                         |

During `checkRepair`, progress messages identify the operation in execution: `Repair: runtime`, `model`, `restore`, `acceleration`, `restoreAcceleration`, `start`, `sample` or `restart` (each with the `Repair: ` prefix). `Repair: model N%` measures bytes read for the model checksum. `Automatic trial: N/T` identifies the active trial among the available candidates. `Automatic: starting` marks the switch to the chosen or fallback worker. Existing download percentage and ETA frames remain available. Only the response supplies final component findings.

OCR pixels are packed BGRA8, `stride = width * 4`; alpha is ignored. Dimensions
must fit the Core limit of 4096 per axis and 64 MiB of pixels, and Windows OCR's
native limit when that engine reads them. This API does not threshold pixels;
PP-OCRv6 results can include an optional `lineConfidence` array aligned with raw
lines and boxes. Each entry contains `detection` and `recognition` scores in
`[0, 1]`, or null if either score is invalid. Windows OCR omits the array. Core
does not apply client subtitle policy to these results.

PP-OCRv6 resizes internally and reports boxes in the frame's own pixels.
Since Core 0.3.5, engine and model transfers use an inactivity timeout instead of a
per-transfer deadline. Core retains partial files and retries temporary failures
up to twice. It checks the returned byte range before appending and verifies the
finished artifact against the shipped size and SHA-256 before installation.
Unreleased: a source that cannot continue at the saved byte sends the whole file
again. An HTTP refusal, a failed redirect or an answer that is not the file moves the
model to the other source. `ENGINE_DOWNLOAD_PAGE` means that the network answered with
a web page, usually its sign-in page; the saved part stays unchanged.
A connection that keeps dropping does not use up the retries while each attempt adds at least
1/1000 of the file. When a source falls below 128 KiB/s, Core measures the other one and moves
to it only if that finishes the file sooner; it returns when the new source fails or is worse.
A source without a working backup is kept however slow it is.
When both sources fail, the message holds the last failure first and the earlier one after
`; `, each as `CODE: Model from <host>: <cause>`. A redirect adds ` (redirected to <host>)`.
Messages never hold the redirect's address. `ENGINE_DISK_SPACE` also reports a drive that
fills up during the download.
An engine that closes before it is ready fails with `ENGINE_START_FAILED` and its exit
status; one that is still not ready at the limit fails with `ENGINE_START_TIMEOUT`.
When another program holds an engine or model file that Core must open, move or remove, Core
waits up to five seconds. Then it fails with `ENGINE_FILE_IN_USE`. When Windows reports "access denied"
instead, as for a folder with a held file, the error keeps the code of the operation.
A downloaded model that waits for the engine check stays in place when
setup stops there. The next `install` verifies its hash and reuses it. The free-space
check asks only for the space that the saved model bytes do not already take.

Optional acceleration transfers retry up to three times, with five seconds to connect and ten seconds without data per attempt. A user-requested, progressing optional download may run for one hour. First-time Setup keeps its 30-minute budget. Once its base model and worker have passed verification, an optional timeout leaves them available for translation.

JSON headers and responses are limited to 256 KiB. OCR timeouts are 1–30000 ms.

`engine` is `windows` (the default when absent) or `ppOcrV6`. A Core that can
run PP-OCRv6 advertises the `ocrPpOcrV6` capability. Unknown parameters are
rejected.

| Parameter | Windows OCR | PP-OCRv6 |
| --- | --- | --- |
| `language` | Optional BCP-47 tag, 1–128 bytes. Absent or `null` uses the Windows user-profile languages. | Absent or `null` only. The embedded recognizer reads Chinese, Japanese and Latin-script text. |
| `maxThreads` | Rejected | Optional, 1–4. Absent uses a third of the logical processors, from 1 to 4. |
| `recognizer` | Rejected | Optional pack id, for example `"korean"`. Omit it or send `null` to use the embedded recognizer. Send the id on each pack frame, including after initialization. |

PP-OCRv6 runs on the CPU with at most four threads, leaving cores to the
translation engine. Use a lower `maxThreads` when the translation engine also
runs on the CPU. PP-OCRv6 cannot be cancelled: its timeout is enforced by
ending the session, as for an unresponsive native call. The first PP-OCRv6
request loads the models; send `ocrInitialize` first so that load is not
counted against a frame's timeout. Core bounds `ocrInitialize` and
`ocrLanguages` to five seconds each.

`ocrRecognizeBgra` requires top-level `payloadBytes = width * height * 4` and
parameters `width`, `height`, `stride`, and `timeoutMs`, plus the optional
`engine`, `language`, `maxThreads` and `recognizer` above. Exactly that many raw BGRA bytes
follow the header's newline, with no trailing delimiter. The next JSON header
begins immediately after the body. Other methods permit only an absent or zero
`payloadBytes`. Consumers require the `ocrRecognizeBgra` capability; there is no
Base64 transport. A PP-OCRv6 frame header looks like this:

```json
{"id":7,"api":1,"method":"ocrRecognizeBgra","payloadBytes":3686400,"params":{"engine":"ppOcrV6","maxThreads":2,"width":1280,"height":720,"stride":5120,"timeoutMs":3000}}
```

When `hello` advertises `ocrSubtitleArea`, a client can send `subtitleArea`
(an unsigned 64-bit integer) on x64 embedded CPU subtitle reads. Use a fresh
ID for each area, session, language or reader change and after moving an area.
Omit it for scans. Core keeps up to six recent detections in memory and
clears them on reader initialization. A change in dimensions forces detection.
For one or two confident white lines, Core checks the entire strip for changes
and can reuse boxes and detection scores for up to three more reads within
one second. Recognition and its scores always come from the current frame.

Core validates `ocrRecognizeBgra` parameters before it reads the body. Because
an invalid header leaves the body boundary unknown, Core does not reply with
`INVALID_PARAMS`: it closes the session. `ocrInitialize` with invalid options
replies `INVALID_PARAMS` and keeps the session.

Native recognition waits for WinRT's completion notification instead of polling.
An expired native deadline returns `OCR_TIMEOUT`; loss of the completion channel
returns `OCR_PROCESS_UNUSABLE`. Both close the session, and consumers discard the
owned process before accepting another image. Cancellation remains best effort
inside WinRT; process termination is the final bound on unresponsive native work.

Core validates the binary envelope, geometry and timeout before allocating or
reading pixels. Invalid binary headers, truncated bodies and bodies incomplete
five seconds after header validation close the session without resynchronization.
Only one binary body can be resident across reading, queuing and execution;
concurrent binary requests close the session. An OCR timeout ends that process;
the consumer must launch a replacement before sending another frame.

Applications use a separate Core instance for OCR so model inference cannot
occupy the recognition channel. Cancelling an active completion discards its
result while the consumer drains the response within the original deadline,
preserving the loaded model. Queued cancellations send no request. Closing stdin,
a transport timeout, or a broken protocol ends the owned session. Consumers must
bound writes as well as reads and reap the exact process they launched.

Handle errors by their effect on the process:

- `OCR_TIMEOUT`, `OCR_PROCESS_UNUSABLE`, `INSTALL_TIMEOUT`, `READY_TIMEOUT`, a
  closed session, or a transport failure: stop and reap that process. Start a
  new Core, repeat `hello`, and repeat `ocrInitialize` before the next frame.
  Sub 1 discards the process and starts a new Core on its next request.
- Other error codes, such as `INVALID_PARAMS` or `NOT_READY`: the process stays
  usable. Correct the request or wait for readiness; do not restart Core only
  because of them.

## Automatic profile

An API 1 Core advertising `automaticProfile` measures two fixed Chinese-to-English
subtitle translations on each eligible installed backend, sequentially. Setup
and the first uncached offline `ready` use the same GGUF and prompts. The Core
limits the comparison to 45 seconds. Each candidate first translates one
unscored warm-up cue. Candidates must then finish both scored translations
with plausible meaning and a clean stop. The NPU goes first, and the comparison
ends there if its slower scored cue took at most 400 ms. Automatic v4 admits
candidates whose slower scored cue took at most 400 ms. It ranks them by worker
CPU time in 25 ms bands, then private commit in 64 MiB bands, then latency. Missing resource
measurements rank last in their dimension. If every successful trial exceeds
400 ms, the fastest wins, with CPU preferred on a tie. The budget only scores
calibration probes and never interrupts a live translation. Core logs each
worker's load time, each trial, the budget, the reason for its choice and the
total calibration time. The policy revision invalidates earlier measurements
once.
Low system headroom defers measurement. Compatibility selects CPU directly.

The partition's `automatic-profile.v1.json` holds only the authored probe
measurements. The cache key covers the policy revision, artifact pins,
the Adreno allowlist, architecture, CPU capacity, Windows build, display
adapters and their drivers, and the signed NPU component. A change triggers calibration at the next
cold readiness check. A Core update alone does not: the new partition copies the
newest matching result from another version of the same app. A partial
comparison can be retried after one hour.
Normal cached readiness verifies the selected worker with a real translation.
Runtime corruption checks, the CPU latch and the NPU cooldown also apply after
calibration. RAM figures are worker private commit, not total device memory.

Clients may query `automaticProfile {}`. It returns `componentId`, `downloadBytes`,
`offer`, `canDownload`, `canCalibrate`, `cpuLocked` and `selected`. The additive
`configureAutomatic` method takes a single `action`. Use `claim` at Start for a
one-time offer, `skip` to defer benchmarking for this start, `download` for
explicit optional provisioning with progress, and `calibrate` for a manual
comparison. Older API 1 cores continue through their original readiness path.

On ARM64 the signed v73 worker requires a present, started Qualcomm compute
accelerator, a driver and a recognized first-generation X Elite/Plus SoC.
OpenCL keeps the narrower, tested Adreno driver guard. On Windows x64 the
installed Vulkan runtime must open a real hardware device and pass the
translation checks. Eligible installations can reuse verified sibling files.
While an earlier Core version or the other client keeps a complete copy,
`automaticProfile` reports no download or offer, because the next start adopts
that copy offline.
Only an explicit setup or an accepted component download uses the network.
Sub 2 owns its BGE process and subtitle matching.

[Snapdragon package, license and original hardware evidence](../docs/evidence/2026-12-05-snapdragon-automatic.md)

## Language catalog

`hello` advertises the additive `languageCatalog` capability. `languages {}`
returns the catalog embedded in this Core
([`config/language-registry.v1.json`](config/language-registry.v1.json),
[ADR-0011](../docs/adr/0011-shared-language-registry.md)): one entry for each of
the 38 languages HY-MT1.5 translates. An entry gives the canonical BCP-47 `tag`,
the `aliases` released clients store (compare them without regard to case), the
model-card `modelCode` where it differs from the tag, `englishName`, ISO 15924
`script`, `direction`, the `promptName` HY-MT expects in its Chinese (`zh`) and
English (`en`) templates, `translation`, and `readers` in preference order.

A reader is `{"kind":"embedded","id":"ppOcrV6"}`,
`{"kind":"pack","id":"eslav"}` (the `recognizer` on OCR requests), or
`{"kind":"windows","tag":...}`, where `tag` is the `language` value for
`ocrInitialize`. `evidence` is `shipping` for routing released before the
catalog, or `admitted` for a reader approved under the multilingual OCR gate
or its [Korean exception](../docs/adr/0012-downloadable-ocr-recognizer-packs.md). A
language without readers is a translation target only. Installed Windows OCR
languages stay in `ocrLanguages`. Consumers keep prompt templates, output
acceptance and reader choice.

Core builds with PP-OCR advertise `ocrRecognizerPacks`. The top-level `packs`
array lists the [pinned packs](config/ocr-packs.v1.json). For example, before
installing Korean its entry is
`{"id":"korean","size":13418787,"tags":["ko"],"script":"Kore","license":"Apache-2.0","installed":false}`.
`size` is the ONNX download size in bytes. Read `languages` again after install
or removal. Each pack's `script` is its ISO 15924 code. The Arabic pack
serves the candidate tags `ar`, `fa`, `ur` and `ug`. Adding a reader to
a language requires the multilingual OCR gate. All four failed the
[x64 exact-line threshold](../docs/evidence/2026-12-12-arabic-script-readers-x64.md).

With the `arabic` recognizer, `ocrRecognizeBgra` returns Arabic-script text
in logical Unicode order. Digits and embedded Latin words keep their reading
order. Percent and currency signs stay on the side where they were drawn.
In a row with right-to-left text, Core reads a minus drawn on either edge of
a number as a leading sign. A row with no strong right-to-left character keeps
its visual order. Core expands Arabic presentation forms into their underlying
characters.
Each line covers one horizontal row, with the rows ordered from top to bottom.
When two detections supply spaces at the same word boundary, Core emits one
space. The row's box encloses the fragments and its detection and recognition
scores are the lowest of each across them.

### Recognition pack storage and repair

`ocrPackInstall` first tries a verified local model. When a download is
needed, Core resumes the transfer and reports progress such as
`Recognition pack: 42% (ETA: 168s)`. It verifies the byte size and SHA-256
for both the model and its ordered dictionary. Core publishes `model.onnx` and
`dictionary.json` together under `ocr-packs/<id>-<model-sha256>/` in the client
partition. Interrupted downloads stay in staging until a later install. Core
embeds a verified copy of each dictionary for offline install and repair.
Korean, East Slavic, Cyrillic, Thai and Tamil models have a second source on
PaddlePaddle's ModelScope account. After an unavailable or slow primary or a digest
mismatch, Core reports `Recognition pack download trying another source.`
Both hosts have independent partial downloads and the same pinned size and
SHA-256. A storage failure stops the operation.
When importing a Core 0.3.0 pack, it keeps the model and supplies the dictionary.

When preparing a version, Core carries forward every still-pinned pack from
the previous client partition, even if its language has never been selected.
It records pending imports so a restart can finish them before reclaim removes
the old partition. Versions and sibling clients can hard-link identical bytes
within the same base, profile and architecture. If linking fails, Core checks
the copy before publishing it. Store installations use their own storage base.

An OCR worker verifies the bytes it loads and keeps the active pack locked.
A switch reuses the detector and thread pool. Removal returns `OCR_PACK_IN_USE`
while a worker holds the pack. A held pack does not block `install` or
`checkRepair`; it only keeps reclaim from removing its partition. An unknown id returns `OCR_PACK_UNKNOWN`.
Selecting an absent pack returns `OCR_PACK_NOT_INSTALLED`. If an installed
pack's model or dictionary is missing or fails verification, selection returns
`OCR_PACK_DAMAGED`. A dictionary/class-count mismatch returns
`OCR_PACK_CLASS_MISMATCH`. Selection and carry-forward use local files only.

`checkRepair` returns `recognitionPacks` entries with `id` and `state`.
`healthy` means both files passed verification. `restored` means Core repaired
the pack from local files. `needsDownload` means a verified model is unavailable
locally and the client can request `ocrPackInstall`. A `failed` entry includes
`detail`. Repair also checks pending imports. Its `allowDownload` option applies
to translation and acceleration. With no installed or pending packs the array is empty.

## Inference recovery

`hello` advertises the additive `recoverInference` capability. Successful
completions carry `inferenceReceipt`; consumers retain it with the raw response,
stop reason, token count, request cap, and actual source length. Reject suspicious
output before display or context/cache admission, then send the receipt and one
of `empty_output`, `too_long`, `repetition_loop`, `garbage_tail`, `prompt_echo`, or
`wrong_language` through the recovery control request. General-text acceptance
must not use a subtitle-only length cap. A `length` stop or timeout alone is not
an inference-corruption report.

Recovery is serialized with other Core operations and has its own 120-second
consumer budget. Consumers skip new and queued translations while recovering;
they never wait for model reload inside a subtitle deadline. A fixed, independent
sample must stop normally, stay within its length bound, and retain the clock
tower sample's meaning. One failed sample, or two distinct strong reports within
60 seconds, confirms failure. Symbol debris and repetition are strong; overlong
output is strong only with a `length` stop. Duplicate receipts and identical
request messages do not increase the streak. A successful probe retains recent
strong evidence. Engine replacement invalidates outstanding receipts.

On Windows ARM64, the primary CPU and NPU workers default to a 48 MiB
limit on historical prompt states. Explicit launch arguments take precedence.
The limit leaves the active context and its prefix reuse intact. A distant
repeat can require more work when its earlier state has been evicted.
The GPU and the auxiliary CPU recovery worker keep their existing settings.

On Windows x64 and ARM64, Core waits 125 ms between CPU health requests
when elapsed startup time is at least one second and under three seconds.
It waits 500 ms outside that interval. Requests are sequential. The timeout
and validation sample still apply.

On Windows x64 with SHA, SSSE3 and SSE4.1, the shared digest reader feeds
the read buffer directly into `sha2`. Other Windows processors use WinRT.
Core checks the pinned runtime archive, executable and expected file
layout before verifying the remaining contents. With more than one
available core on x64 Windows it can read the model during that final
check. A runtime failure cancels the outstanding model read between chunks.
Startup requires both checks to pass.

The primary x64 Windows CPU worker uses `KMP_BLOCKTIME=20` to reduce
CPU time spent waiting for another request. Core leaves explicit
`KMP_BLOCKTIME`, `KMP_LIBRARY` and `OMP_WAIT_POLICY` settings alone.
The change does not apply to accelerators or the recovery worker.
See the [ARM64 results](../docs/evidence/2026-12-17-core-readiness-and-memory.md)
and [x64 results](../docs/evidence/2026-12-18-nuc-core.md).

On ARM64, ordinary CPU completions use multiple workers sized to the process's
available cores. The logical batch size is 16 so llama.cpp can process a
cancellation between batches. For the shipped CPU policy, a request still
running halfway through its budget prompts Core to prepare a separate,
single-threaded slot using the same mapped model. Only an actual completion
timeout sends the next request to that slot. Waiting for readiness and translating share
the new request's deadline. After that recovery attempt, ordinary requests return to the primary engine. A
failed or timed-out recovery retires the auxiliary process, as does a primary
completion in the first half of its budget. Core reaps retired processes on a
blocking task while returning the completion response. The recovery slot stays
occupied until reap finishes. The `shutdown` request waits for recovery process
exit before releasing the asset lease. Both explicit CPU selection and GPU
fallback use this policy. Each engine tracks its own inference receipts.
[ARM64 release measurements](../docs/evidence/2026-12-04-arm64-adaptive-cpu.md)

Confirmed GPU failure emits the progress message `inferenceCpuLocked` before
stopping the owned runtime, then loads and validates CPU. Status includes
`cpuLocked`. Consumers retain this latch for the application lifetime and send
optional `forceCpu: true` in every replacement Core's `hello`. Startup GPU
fallback emits the same event; consumers retain the latch from progress and status. CPU validation
failure returns `INFERENCE_FAILED`, stops the engine, and requires explicit
retry. There is no automatic GPU restart after confirmed corruption.

The memory-headroom gate and session CPU fallback reduce GPU exposure associated
with issues #105 and #215. They do not establish the cause of, or prevent, the
reported `SOC_CRITICAL_DEVICE_REMOVED` bugcheck. A new Core release and reviewed
consumer pin are required to deliver these controls in packaged applications.

## Installation and compatibility

The embedded `config/engine-manifest.v1.json` is the sole authority for HY-MT
assets. Remote manifest refresh is disabled. Its schema retains the historical
`minimumAppVersion` and `embeddedApplicationRelease` names; those fields are not
the Core API/version negotiation contract.

Core storage defaults to
`%LOCALAPPDATA%/Meowcal/Core/<client>/<profile>/<version>/<architecture>`. Running
engines hold shared leases; install/repair requires exclusive access. Assets
from other Core partitions are imported as hard links; legacy migration copies
verified archives and models. Both reconstruct the runtime tree. Once ready,
Core keeps its client's newest other complete install for rollback, removes the
rest, and links identical models in other partitions to its own. Old application
installations are left in place.

Unreleased: a Microsoft Store package can carry the base runtime unpacked in
`runtime/<runtime id>` beside `meowcal-core.exe`, because Smart App Control
blocks unsigned programs in Core storage. Core then starts the engine there,
never unpacks its embedded archive, and stores only the model. The folder must
hold exactly the files in `config/packaged-runtimes.v1.json`; otherwise setup and
startup fail with `CORE_PROGRAM_PACKAGED`, because only Windows can repair a
package. `--version-json` verifies the folder and reports its runtime ID as
`packagedRuntime` (`null` without one). Without the folder nothing changes.

`config/packaged-runtimes.v1.json` lists the archive members that
`llama-server.exe` loads. Update it together with the runtime entries of the
engine manifest; a test compares their executable hashes.

Applications pin an exact version and archive digest. A new release cannot
silently replace another application's selected version. Runtime archives use
`meowcal-core-v<version>-windows-<arm64|x64>.zip` and independent `core-v<version>`
tags. Core releases do not update the application's `latest.json`.

See [ADR-0004](../docs/adr/0004-versioned-meowcal-core.md) for ownership and
distribution decisions and [ADR-0005](../docs/adr/0005-client-partitioned-core-storage.md)
for the storage layout. Native OCR, model inference, coexistence, migration,
and rollback require real Windows verification in addition to contract tests.

## Experimental DirectX subtitle detection

Sub 1 uses RTen by default. **GPU text detection** opts in to
DirectX detection for the verified layouts below. The preference applies
to the next capture session and does not change translation.
**Engine → CPU compatibility mode** and GPU recovery take precedence. To disable this path for
one launch set `MEOWCAL_OCR_DIRECTX=0` in the process environment. The override does not change
the saved preference. No provider or extra model is downloaded.

Windows x64 and ARM64 builds of Core advertise `ocrLayoutDirectXOptIn` in the API 1
`hello` response to Sub 1 unless CPU is forced. Only after that response
may the App include `directxLayout: true` in `ocrRecognizeBgra`. Older Core
versions reject unknown fields. Missing or false means RTen and releases any
binding on the next read. The opt-in capability replaces the unreleased
`ocrLayoutDirectX` name so a client without the switch sends no hint. Requests with less
than 250 ms of timeout budget stay on RTen.

The App checks every active physical crop after an edit. It sends the hint
only for subtitle reads in either of these layouts, once GPU translation
(four reader threads) or automatic CPU translation (two) is ready. An
explicit CPU choice, a recovery lock or a different backend suppresses it.

- Two areas in either order, one 960 × 120 or 960 × 160 and one 1152 × 150.
- Four areas of 1024 × 150 each.

A single area, automatic scans and all other layouts stay on RTen. Cached
reads still count toward the active layout. These exact dimensions are for
validation. Do not resize a selection to qualify.

The inbox Windows ML device and its model session must identify the same
DXGI adapter. Core requires a valid DXCore hardware graphics device with
Direct3D 12 support and rejects software and remote adapters. No GPU name
or vendor selects the detector. More than 8 GiB of physical RAM, at least
4 GiB available in both RAM and commit, and a 4 GiB pool are required.
The pool is dedicated video memory on a discrete adapter and shared system
memory on an integrated one. Each inference requires at least 1 GiB free in
the process's local WDDM budget, including on unified memory systems.
These checks do not predict speed or establish testing on every adapter.

Other sizes and recognizer packs keep using RTen. The reader uses its normal
preprocessing, box extraction and recognition. The worker verifies the
embedded graph hash before changing the ONNX IR declaration in memory for
inbox compatibility.

The first eligible read runs on the CPU. A second consecutive eligible read
can start preparation on a background thread while RTen handles that frame.
One worker per Windows session reuses a single model session and at most
three bindings. A new shape uses RTen until its binding has warmed.
The worker checks output shape and probabilities. RTen supplies the result
until a nonempty input agrees on every text rectangle for that binding.
A mismatch retires the worker and keeps the CPU result. Any
request for a fourth binding retires this worker. A busy slot sends
other readers to RTen without waiting. Each request waits up to 60 ms
for its own inference. An error or timeout retires the worker and retries
that frame on RTen. A size change returns to CPU immediately. Clearing the
reader drops the channel and lets the worker release its resources after
any in-flight call.

This path is for isolated validation. Check App-level cue coverage and
translation latency before using detector timings to judge playback.
