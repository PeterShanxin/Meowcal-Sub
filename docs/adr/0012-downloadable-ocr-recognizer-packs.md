# ADR-0012: Downloadable OCR recognizer packs and Automatic reader choice

**Date:** 2026-12-11  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** [ADR-0002](0002-shipped-engine-manifest-authenticity.md),
[ADR-0004](0004-versioned-meowcal-core.md),
[ADR-0005](0005-client-partitioned-core-storage.md),
[ADR-0006](0006-store-distribution-channel.md),
[ADR-0007](0007-embedded-pp-ocr-recognizer.md),
[ADR-0011](0011-shared-language-registry.md),
[spike](../plans/2026-12-11-ocr-language-pack-spike.md)

## Context

ADR-0007 embedded PP-OCRv6 small in Core and rejected run-time model downloads
because they need an install and repair path. PP-OCRv6 reads Chinese, Japanese
and Latin scripts. Korean goes to Windows OCR, and Cyrillic, Thai and Indic
subtitles have no reader. PaddleOCR has no per-language v6 models, and the
larger v6 tier has the same dictionary.

The compatibility spike ran ten official PP-OCRv5 per-language recognizers in
Core's RTen behind the embedded v6 detector, with no new operators. On
synthetic frames, Korean went from 0/10 to 9/10 exact lines; Cyrillic, Thai,
Devanagari and Tamil reached 70-100%. Telugu reached 50%. Arabic-script packs
failed without reading-order work. Each pack is 7.8-13.4 MB. Core already
verifies, installs, repairs and shares HY-MT files.

## Decision

- **Embedded default stays.** The PP-OCRv6 detector and recognizer remain
  compiled into Core. Nothing that reads today needs a download after upgrade.
- **Recognizer packs.** A pack is one PP-OCRv5 recognizer and its ordered
  dictionary. Core's embedded manifest pins each pack: revision-pinned source
  URL, byte size and SHA-256 of the model and source YAML, the embedded
  dictionary's size and SHA-256, license, and the registry tags it serves.
  Core embeds the ordered dictionary as a UTF-8 JSON array. Remote manifest
  refresh stays disabled (ADR-0002). Adding or
  replacing a pack is a Core release.
- **Install.** Core downloads the model only on an explicit user request: a Setup
  choice, a Settings action, or accepting an offer when a chosen source
  language needs it. It verifies the model before promotion and stores it
  in the client partition (ADR-0005).
- **Kept across upgrades.** When a new Core version prepares its partition, it
  imports every pack installed in the previous partition that its manifest
  still pins, before storage reclaim removes that partition, whether or not
  the pack's language is selected. Import uses a hard link and falls back to a
  verified copy. It never downloads.
- **Sharing.** Sibling partitions of the same storage base, profile and
  architecture reuse identical verified packs, as ADR-0005 allows for models.
  The Store channel's separate base (ADR-0006) keeps its own copy.
- **API 1, additive.** Capability `ocrRecognizerPacks`. Pack metadata and
  installed state appear only in the ADR-0011 `languages` reply.
  `ocrPackInstall {id}` reports progress frames in the existing format, and
  `ocrPackRemove {id}` deletes an unused pack. `ocrInitialize` and
  `ocrRecognizeBgra` accept an optional `recognizer` pack id with the PP-OCR
  engine; absent keeps the embedded recognizer. `checkRepair` reports packs in
  a separate `recognitionPacks` finding. Sub 1 keeps its own `recognition`
  result, which tests whether the active reader starts and reads a frame.
- **Accelerator stays bundled.** `install` keeps installing the optional
  Snapdragon NPU runtime on eligible PCs after the required files, as today.
  Setup lists it as an included item with its size; it is not a separate
  choice. A failed accelerator download does not block translation.
- **Reader choice belongs to the client.** For each source language the
  registry orders the readers. Clients apply the profile:
  - **Automatic** uses the first installed reader in registry order. When the
    preferred reader is a pack that is not installed, the app offers it and
    uses the next installed reader meanwhile.
  - **Compatibility** uses Windows OCR and the CPU, as today.
  - **Custom** keeps the user's Advanced engine. If that engine cannot read
    the source language or fails to start, the session reports it with a
    reason code and does not switch reader silently.
  - Under Automatic, when a reader fails to start or its files fail
    verification, the session moves to the next installed reader and records
    a reason code.
  Released settings store the engine and CPU-only mode, not who chose them, so
  diagnostics report the origin of an existing choice as `unknown`.
- **Admission gate.** A pack or Windows reader replaces a `shipping` reader,
  or makes a language a new subtitle source, only after the multilingual OCR
  gate passes. The gate measures the complete application recognition path on
  native hardware against the current reader with the same subtitle strips,
  thread limits and translation load, as ADR-0004's budget defines: cold
  start, median, 95th percentile, share of reads over 250 ms, and correct cues
  reaching the overlay. Thresholds are fixed before scoring held-out footage.
- **Windows OCR** remains the Compatibility reader and the fallback for
  languages it can read on that PC.

This amends ADR-0007 in two places: additional recognizers are downloadable,
and Korean uses its pack when installed instead of always using Windows OCR.
The embedded engine, RTen runtime and thread limits of ADR-0007 stand.

## 2026-12-12 Korean reader exception

For Korean alone, an existing source, prefer the optional pack in Automatic
under the [comparative decision](../evidence/2026-12-12-korean-reader-comparison.md).
It delivered more correct lines on the same inputs than the shipping Windows
reader and stayed within the 250 ms interval in these samples. It was slower
than the relative latency limit. The full live gate remains incomplete.
A missing, corrupt or unstartable pack falls back to Windows when available.
Compatibility and explicit Windows choices keep their existing route.
This exception does not relax the admission gate for any other reader.

## Consequences

- Korean, Russian, Ukrainian, Kazakh, Thai, Hindi, Marathi and Tamil can
  become subtitle sources without growing the Core executable. Telugu and the
  Arabic-script languages are candidates until they pass the gate.
- Korean no longer depends on a Windows language pack when its pack is
  installed.
- Core gains install, carry-forward, verify, repair and remove paths for small
  files. They reuse the HY-MT transfer, verification and lease code.
- Packs download from Hugging Face, the host the HY-MT model already uses. A
  user who cannot reach it keeps the embedded languages and Windows OCR.
- Each pack's Apache-2.0 notice appears in Core's license output and in the
  Settings pack details.

## Alternatives considered

- **Embed every pack.** About 85 MB more in every Core archive and installer,
  for scripts most users never read.
- **Use only Windows OCR for new scripts.** It needs elevated installs, has the
  frame-to-frame instability ADR-0007 measured, and its coverage of Indic
  scripts and Thai is unverified.
- **PP-OCRv6 medium.** Same dictionary as small; it adds no script.
- **ONNX Runtime for packs.** RTen runs them; a second runtime would add a
  native library to sign and ship.
- **Benchmark readers on each PC like the translation backend.** Reader
  quality depends on language and script, not hardware. Registry order from
  gated evidence is deterministic.

## Verification and follow-up

- Core tests: manifest digests, atomic install, carry-forward across two Core
  upgrades with first use offline and then rollback, corrupt-file repair,
  remove while unused, dictionary and class-count check (18,708 dictionary
  entries, 18,709 printable classes with the space, 18,710 outputs with the
  blank for v6), and unchanged embedded behavior without `recognizer`.
- Plan item M11 defines the gate and runs it on the Core candidate that is
  then released and pinned.
- Plan items M9 and M10 implement reader choice and pack management in Sub 1;
  M17 adopts them in Sub 2.
