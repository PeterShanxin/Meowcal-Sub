# ADR-0012: Downloadable OCR recognizer packs and Automatic reader choice

**Date:** 2026-12-11  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** [ADR-0002](0002-shipped-engine-manifest-authenticity.md),
[ADR-0005](0005-client-partitioned-core-storage.md),
[ADR-0007](0007-embedded-pp-ocr-recognizer.md),
[ADR-0011](0011-shared-language-registry.md),
[spike](../plans/2026-12-11-ocr-language-pack-spike.md)

## Context

ADR-0007 embedded PP-OCRv6 small in Core and rejected run-time model downloads
because they need an install and repair path. PP-OCRv6 reads Chinese, Japanese
and Latin scripts only. Korean goes to Windows OCR, and Cyrillic, Thai and Indic
subtitles have no reader at all. PaddleOCR has no per-language v6 models, and
the larger v6 tier has the same dictionary.

The compatibility spike ran ten official PP-OCRv5 per-language recognizers in
Core's RTen behind the embedded v6 detector, with no new operators. Korean went
from 0/10 to 9/10 exact lines; Cyrillic, Thai, Devanagari and Tamil reached
70-100%. Arabic-script packs failed without reading-order work. Each pack is
7.8-13.4 MB. Core already has a verified download, install, repair and
partition-sharing path for HY-MT.

## Decision

- **Embedded default stays.** The PP-OCRv6 detector and recognizer remain
  compiled into Core. Nothing that reads today needs a download after upgrade.
- **Recognizer packs.** A pack is one PP-OCRv5 recognizer and its ordered
  dictionary. Core's embedded manifest pins each pack: revision-pinned source
  URL, byte size, SHA-256 of both files, license, and the registry tags it
  serves. Remote manifest refresh stays disabled (ADR-0002). Adding or replacing
  a pack is a Core release.
- **Install.** Core downloads a pack only on an explicit request from the user:
  a Setup choice, a Settings action, or accepting an offer when a chosen source
  language needs it. It installs the model and dictionary together, verifies
  both before promotion, and stores them in the client partition (ADR-0005).
  Other partitions reuse identical verified files by hard link, so Sub 1 and
  Sub 2 do not download the same pack twice.
- **API 1, additive.** Capability `ocrRecognizerPacks`. `ocrPacks {}` lists
  packs with languages, size and installed state. `ocrPackInstall {id}` reports
  progress frames in the existing format. `ocrPackRemove {id}` deletes an
  unused pack. `ocrInitialize` and `ocrRecognizeBgra` accept an optional
  `recognizer` pack id with the PP-OCR engine; absent keeps the embedded
  recognizer. `checkRepair` reports a `recognition` finding per installed pack.
- **Reader choice belongs to the client.** For each source language the
  registry orders the admitted readers. Clients apply their profile:
  - **Automatic** uses the first installed reader in registry order. When the
    preferred reader is a pack that is not installed, the app offers it and uses
    the next installed reader meanwhile.
  - **Compatibility** uses Windows OCR and the CPU, as it does today.
  - An explicit Advanced choice is honored. The app reports when the chosen
    engine cannot read the source language instead of switching silently.
  - When a reader fails to start or its files fail verification, the session
    moves to the next installed reader and records a fallback reason code.
- **Admission gate.** A reader enters the registry for a language only after
  the multilingual OCR gate passes on synthetic and real subtitles within the
  Core OCR latency budgets. Arabic-script packs wait for logical reading-order
  support and their own gate.
- **Windows OCR** remains the Compatibility reader and the fallback for
  languages it can read on that PC.

This amends ADR-0007's packaging clause for additional recognizers. The
embedded engine, RTen runtime and thread limits of ADR-0007 stand.

## Consequences

- Korean, Russian, Ukrainian, Kazakh, Thai, Hindi, Marathi, Tamil and Telugu
  can become subtitle sources without growing the Core executable.
- Korean no longer depends on a Windows language pack when its pack is
  installed.
- Core gains install, verify, repair and remove paths for small files. They
  reuse the HY-MT transfer, verification and lease code rather than adding a
  second mechanism.
- Packs download from Hugging Face, the host the HY-MT model already uses.
  A user who cannot reach it keeps the embedded languages and Windows OCR.
- Each pack carries its Apache-2.0 notice in Core's license output and in the
  Settings pack details.

## Alternatives considered

- **Embed every pack.** About 85 MB more in every Core archive and installer,
  for scripts most users never read.
- **Use only Windows OCR for new scripts.** It needs elevated installs, has
  the frame-to-frame instability ADR-0007 measured, and its coverage of Indic
  scripts and Thai is unverified.
- **PP-OCRv6 medium.** Same dictionary as small; it adds no script.
- **ONNX Runtime for packs.** RTen runs them; a second runtime would add a
  native library to sign and ship.
- **Benchmark readers on each PC like the translation backend.** Reader
  quality depends on language and script, not hardware. Registry order from
  gated evidence is simpler and deterministic.

## Verification and follow-up

- Core tests: pack manifest digests, atomic install, corrupt-file repair,
  remove while unused, recognizer and dictionary class-count check, and
  embedded behavior unchanged without `recognizer`.
- Plan item M11 defines and runs the gate per language on both architectures.
- Plan items M9 and M10 implement routing, fallback reasons and pack
  management in Sub 1; M17 adopts them in Sub 2.
