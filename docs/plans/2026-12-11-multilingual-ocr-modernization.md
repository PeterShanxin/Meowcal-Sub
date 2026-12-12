# Multilingual Expansion and OCR Modernization

**Date:** 2026-12-11
**Status:** Plan. Decisions are in ADR-0011, ADR-0012 and ADR-0013.
**Scope:** Meowcal Sub 1 from v0.15.0, Meowcal Core, and the Meowcal Sub 2
consumers of both.

This plan opens every language that HY-MT1.5 translates, reads more subtitle
scripts, rebuilds first-run Setup, and adds runtime diagnostics and opt-in
usage statistics. It records what was verified, what was not, the decisions,
and the delivery order. GitHub milestone **Multilingual Expansion & OCR
Modernization** tracks the work.

## Decisions

| ADR | Decision |
| --- | --- |
| [0011](../adr/0011-shared-language-registry.md) | Core owns one language capability registry. Clients take translation, OCR and display facts from it and keep their own prompt and acceptance policy. |
| [0012](../adr/0012-downloadable-ocr-recognizer-packs.md) | PP-OCRv6 stays embedded. Other scripts use pinned, downloadable PP-OCRv5 recognizer packs that reuse the v6 detector. Automatic picks the best installed reader per source language. Windows OCR stays as Compatibility and fallback. |
| [0013](../adr/0013-runtime-diagnostics-and-opt-in-usage.md) | One text-free Runtime Diagnostics record feeds local logs, feedback and opt-in usage statistics. Usage upload is off until the user turns it on. |

## Findings

Each finding names its evidence. "Unverified" means nobody measured it.

### Languages today

- Sub 1 offers the same 8 languages as source and target: `zh-CN`, `zh-TW`,
  `ja-JP`, `ko-KR`, `en-US`, `es-ES`, `fr-FR`, `de-DE`
  ([`src/ui/languages.ts`](../../src/ui/languages.ts)). The list is copied in at
  least four places. `session_languages::validate` accepts only tags on that
  list, so a translation target that needs no reader is refused. Separately,
  `ocr_language_packs::capability_tag` is the allowlist for the elevated Windows
  OCR installer and stays a security boundary. Sub 2 keeps its own copy with
  different codes (`zh`, `zht`), plus subtitle-provider mappings.
- No document gives a quality reason for the limit. It traces to the curated
  redesign MVP and to the Windows OCR install allowlist.
- **Defect:** the prompt label is keyed on the primary subtag, so a `zh-TW`
  target produces `中文` / `Chinese`, the same label as Simplified Chinese
  ([`prompt_router.rs`](../../src-tauri/src/llm/prompt_router.rs)). Sub 2 labels
  Traditional Chinese correctly.
- Output validation rejects empty output, prompt echo, corruption, repetition
  and overlong subtitle output for every target (the 240-character cap applies
  only when subtitle shape is required). Its wrong-script check covers English
  and CJK targets only.
- The overlay sets `font-family: "Segoe UI"` with no fallback list, has no
  `lang` or `dir` on subtitle text, and `overlay.html` declares `lang="en"`.
- The UI languages are English and Simplified Chinese, stored separately from
  subtitle languages. This plan does not add UI languages.
- Translation evaluation covers zh→en (10 cases) and ja→en (2 cases).

### HY-MT1.5

Verified from the [HY-MT1.5-7B model card](https://huggingface.co/tencent/HY-MT1.5-7B):
33 languages and 5 ethnic-minority languages or dialects. The shipped model is
HY-MT1.5-1.8B Q4_K_M; the card states the same language set for both sizes.

- 33: Chinese, English, French, Portuguese, Spanish, Japanese, Turkish,
  Russian, Arabic, Korean, Thai, Italian, German, Vietnamese, Malay,
  Indonesian, Filipino, Hindi, Traditional Chinese, Polish, Czech, Dutch,
  Khmer, Burmese, Persian, Gujarati, Urdu, Telugu, Marathi, Hebrew, Bengali,
  Tamil, Ukrainian.
- 5: Tibetan, Kazakh, Mongolian, Uyghur, Cantonese.
- Prompts: a Chinese template when either side is Chinese, and an English
  template otherwise. Sub 1's `prompt_router` already uses both.
- The model license excludes use in the EU, UK and South Korea. Korean as a
  subtitle language is unaffected; the territory exclusion is unchanged.

### OCR

- Core embeds PP-OCRv6 small (detector 9.9 MB, recognizer 21.2 MB, 18,708
  dictionary entries) and runs it with RTen 0.28
  ([ADR-0007](../adr/0007-embedded-pp-ocr-recognizer.md)). There is no runtime
  model download, no per-language recognizer and no classifier.
- The embedded dictionary contains no Hangul, Cyrillic, Arabic, Hebrew, Thai,
  Devanagari, Bengali, Gujarati, Tamil, Telugu, Khmer, Myanmar or Tibetan code
  points, and lacks most Vietnamese tone-mark letters (ạ ả ấ ầ ẩ ẫ ậ). Counted
  from `core/models/ppocr/PP-OCRv6_rec_small_dict.txt`.
- PP-OCRv6 is one unified recognizer: Chinese, Traditional Chinese, English,
  Japanese and 46 Latin-script languages. There are no per-language v6 models.
  PP-OCRv6 medium has the same 18,708-character dictionary as small, so a larger
  tier adds no script. Verified from the PaddleOCR documentation and the
  published `inference.yml` files.
- PP-OCRv5 publishes per-language mobile recognizers: Korean, Latin, East
  Slavic, Cyrillic, Arabic, Thai, Greek, Devanagari, Tamil, Telugu and English,
  each 7.8-13.4 MB as official ONNX.
- **Compatibility spike** ([full report](2026-12-11-ocr-language-pack-spike.md)):
  all ten v5 recognizers load and run in Core's RTen with no new operators,
  behind the embedded v6 detector. They share Core's 48-pixel line height,
  channel order, normalization and CTC blank. The v6 detector found exactly one
  line in each of 190 frames: 19 languages, five sentences at two sizes, on a
  plain background. Synthetic subtitle frames, x64, two threads:

  | Language | Embedded v6 CER / exact | v5 pack CER / exact |
  | --- | ---: | ---: |
  | Korean | 95.8% / 0% | 0.8% / 90% |
  | Russian | 81.1% / 0% | 0.0% / 100% |
  | Ukrainian | 80.4% / 0% | 1.1% / 80% |
  | Kazakh | 81.8% / 0% | 1.1% / 80% |
  | Thai | 100% / 0% | 2.3% / 70% |
  | Hindi | 97.1% / 0% | 1.9% / 70% |
  | Marathi | 91.5% / 0% | 2.1% / 70% |
  | Tamil | 86.9% / 0% | 0.4% / 90% |
  | Telugu | 88.2% / 0% | 4.7% / 50% |
  | Arabic | 100% / 0% | 78.3% / 0% (8.2% after reading-order correction) |
  | Persian | 95.5% / 0% | 79.2% / 0% (15.3% corrected) |
  | Urdu | 100% / 0% | 83.8% / 0% (36.8% corrected) |
  | Vietnamese | 19.5% / 0% | 19.5% / 0% (Latin v5 pack) |
  | Turkish, Polish, Indonesian | 0-1% / 80-100% | 0-0.5% / 90-100% |

  Recognition time per crop: Korean pack 19.4 ms median against 15.7 ms for
  v6. Whole-frame times were equal within noise. Crop timing is diagnostic
  only: ADR-0004's budget covers the whole recognition path. Unmeasured: real
  footage, moving backgrounds, ARM64, capture and transport, Sub 1's confidence
  filter, concurrent translation, and installation in a shipping client.
- Windows OCR: only `en-US` and `zh-Hans-CN` were installed on the spike
  machine. Listing the installable OCR capabilities needs elevation and was not
  run. **The Windows OCR language list is unverified** for Hebrew, Arabic,
  Vietnamese and the Indic scripts.
- Sub 1's Automatic profile chooses the translation backend (CPU, GPU, NPU).
  It does not choose the OCR engine: PP-OCRv6 is fixed except that any `ko`
  source is forced to Windows OCR. A PP-OCRv6 start failure shows an error and
  does not fall back. Sub 2 already has a language-based OCR `auto`: it prefers
  an installed Windows reader for the exact language, then PP-OCRv6, and falls
  back to Windows OCR when PP-OCRv6 fails. Moving Sub 2 to registry order can
  change its reader for English, Chinese and Japanese, so that change needs the
  same gate.
- Core keeps the newest previous partition for rollback and removes older ones
  after an upgrade; only the HY-MT model is shared between partitions today. A
  downloaded pack would be lost after two upgrades unless Core carries it
  forward.

### Setup today

Captured from the UI audit preview (`npm run dev:ui-audit`) at the native
680 × 500 Setup size. These are browser renders with mocked Core responses, not
native evidence.

| Step | English | Chinese |
| --- | --- | --- |
| Welcome | ![](2026-12-11-multilingual-ocr/setup-1-welcome-en.png) | ![](2026-12-11-multilingual-ocr/setup-1-welcome-zh.png) |
| Model terms | ![](2026-12-11-multilingual-ocr/setup-2-terms-en.png) | ![](2026-12-11-multilingual-ocr/setup-2-terms-zh.png) |
| Download | ![](2026-12-11-multilingual-ocr/setup-3-progress-en.png) | ![](2026-12-11-multilingual-ocr/setup-3-progress-zh.png) |
| Failure | ![](2026-12-11-multilingual-ocr/setup-3-failed-en.png) | ![](2026-12-11-multilingual-ocr/setup-3-failed-zh.png) |
| Ready | ![](2026-12-11-multilingual-ocr/setup-4-ready-en.png) | ![](2026-12-11-multilingual-ocr/setup-4-ready-zh.png) |
| Home language picker (1000 × 700) | ![](2026-12-11-multilingual-ocr/home-language-picker-en.png) | ![](2026-12-11-multilingual-ocr/home-language-picker-zh.png) |

Review findings:

- Welcome shows only a heading. It does not say what will be installed.
- Model terms states "about 1.1 GB" as fixed text. It does not list the
  runtime, the optional accelerator or any OCR choice.
- Download is one status line with a spinner: no bar, no per-item list, no
  cancel while working.
- A failure shows its `ENGINE_*` support code and copyable details; an error
  without a code becomes `ENGINE_SETUP_FAILED` (the generic code in the
  screenshot comes from a mocked error). Try again re-enters the whole install;
  Core reuses verified files but the user cannot retry or skip one item.
- One Core `install` call also installs the Snapdragon NPU runtime (about
  113 MB) on Snapdragon X1 PCs. This stays as is; Setup shows it as an
  included item with its size.
- Setup does not load the selected theme or Reduce motion
  ([#444](https://github.com/PeterShanxin/Meowcal-Sub/issues/444) left it out),
  so it is always Midnight. "Step N of 4" is a fixed i18n key.
- The searchable picker supports separate source and target lists. Home offers
  to install a missing Windows reader for the selected source.
- Whether Setup appears depends on a WebView `localStorage` flag. A verified
  existing engine then shows "Existing setup detected" without downloading.
  Readiness should keep coming from verified engine state.

### Analytics and feedback today

- Neither app sends telemetry. The README, the usage guide and the Store
  listing promise local capture, recognition and translation, and list the
  network uses. Issue [#341](https://github.com/PeterShanxin/Meowcal-Sub/issues/341)
  records Partner Center Insights as the Store baseline.
- No Adoption Dashboard exists. It is created by this plan.
- Feedback v3 ([ADR-0010](../adr/0010-markdown-feedback.md)) encrypts
  `diagnostics.json`, which holds only `{version, stages}`. The runtime
  environment (profile, OCR engine, languages, backend, hardware) is not sent.
- Runtime facts exist in pieces: `feedback/trace.rs`, `TranslationPayload`
  metadata, `EngineStatusSnapshot`, Core's Automatic `ResultSet`, and
  `ocr::session_engine`. `app_logging::profile_label` means the build
  profile, not the user's Profile; new code must not reuse that name.

## Language matrix

Sub 1 offers 36 of the 38 HY-MT translation targets. Kazakh and Mongolian stay
out of the picker until HY-MT reliably produces Cyrillic. See the
[x64 results](../evidence/2026-12-11-hy-mt-targets-x64.md). The eight current sources
keep their current readers except for the Korean decision below. All other new
sources and replacements need a passed M11 gate. "v6" is the embedded recognizer. "Pack"
names a PP-OCRv5 recognizer pack. "Candidate" means not yet evaluated or below
the proposed thresholds; "none known" means no evaluated PP-OCR model reads it.

| Language | Tag | Script | Source reader at release | Evidence |
| --- | --- | --- | --- | --- |
| Chinese (Simplified) | `zh-Hans` | Hans | v6 (shipping) | ADR-0007, spike |
| Chinese (Traditional) | `zh-Hant` | Hant | v6 (shipping) | Offered today |
| Cantonese | `yue` | Hant | v6 candidate | Written Chinese; gate required |
| English | `en` | Latn | v6 (shipping) | ADR-0007, spike |
| Japanese | `ja` | Jpan | v6 (shipping) | PR #396 real track |
| French, German, Spanish | `fr`, `de`, `es` | Latn | v6 (shipping) | Offered today |
| Portuguese, Italian, Dutch, Czech, Malay, Filipino | `pt`, `it`, `nl`, `cs`, `ms`, `fil` (model card `tl`) | Latn | v6 candidate | Dictionary covers the letters; gate required |
| Turkish, Polish, Indonesian | `tr`, `pl`, `id` | Latn | v6 candidate | Spike passed on synthetic frames; gate required |
| Korean | `ko` | Kore | Korean pack with Windows fallback | [Korean exception, live gate incomplete](../evidence/2026-12-12-korean-reader-comparison.md) |
| Russian, Ukrainian | `ru`, `uk` | Cyrl | East Slavic pack candidate | Spike |
| Kazakh | `kk` | Cyrl | Cyrillic pack candidate | Spike |
| Mongolian | `mn` | Cyrl | Cyrillic pack candidate | Not evaluated |
| Thai | `th` | Thai | Thai pack candidate | Spike |
| Hindi, Marathi | `hi`, `mr` | Deva | Devanagari pack candidate | Spike |
| Tamil | `ta` | Taml | Tamil pack candidate | Spike |
| Telugu | `te` | Telu | Telugu pack candidate | Spike: 50% exact, below the proposed 70% floor |
| Arabic, Persian, Urdu, Uyghur | `ar`, `fa`, `ur`, `ug` | Arab | Translation targets only. Windows OCR remains unverified. | [All four failed the x64 exact-line gate after the reading-order fix](../evidence/2026-12-12-arabic-script-readers-x64.md) |
| Vietnamese | `vi` | Latn | Windows OCR candidate | v6 small and the Latin v5 pack both failed (0% exact) |
| Hebrew | `he` | Hebr | Windows OCR candidate | None known in PP-OCR |
| Bengali, Gujarati, Khmer, Burmese, Tibetan | `bn`, `gu`, `km`, `my`, `bo` | various | Target only | None known |

Stored settings keep their current values (`zh-CN`, `en-US`, ...). The registry
maps them as aliases, so no settings migration rewrites user data.

## Milestone and issues

Epic [#494](https://github.com/PeterShanxin/Meowcal-Sub/issues/494) holds the
live checklist. Sub 2 items are in the Meowcal Sub 2 repository.

| ID | Issue | Repository | Work | Depends on |
| --- | --- | --- | --- | --- |
| M0 | This pull request | Sub 1 | Record research, spike and decisions (this plan) | — |
| M1 | [#477](https://github.com/PeterShanxin/Meowcal-Sub/issues/477) | Sub 1 | Fix the Traditional Chinese target prompt label | — |
| M2 | [#478](https://github.com/PeterShanxin/Meowcal-Sub/issues/478) | Core | Language capability registry and `languages` API | M0 |
| M3 | [#482](https://github.com/PeterShanxin/Meowcal-Sub/issues/482) | Sub 1 | Read Core 0.3.0’s catalog and keep the eight released picker choices | M2, Core release |
| M4 | [#483](https://github.com/PeterShanxin/Meowcal-Sub/issues/483) | Sub 1 | Offer 36 HY-MT targets with per-script output checks (closes #474) | M3 |
| M5 | [#484](https://github.com/PeterShanxin/Meowcal-Sub/issues/484) | Sub 1 | Searchable language picker | M3 |
| M6 | [#485](https://github.com/PeterShanxin/Meowcal-Sub/issues/485) | Sub 1 | Overlay font fallback, `lang` and right-to-left text | M3 |
| M7 | [#479](https://github.com/PeterShanxin/Meowcal-Sub/issues/479) | Core | Downloadable OCR recognizer packs, carry-forward and recognizer selection | M0 |
| M8 | [#480](https://github.com/PeterShanxin/Meowcal-Sub/issues/480) | Core | Arabic-script reading order and gate | M7, M11 |
| M9 | [#486](https://github.com/PeterShanxin/Meowcal-Sub/issues/486) | Sub 1 | Automatic recognizer routing and fallback reasons | M3, M7, M11, Core release |
| M10 | [#487](https://github.com/PeterShanxin/Meowcal-Sub/issues/487) | Sub 1 | Recognition packs in Settings and Check & Repair | M5, M9 |
| M11 | [#481](https://github.com/PeterShanxin/Meowcal-Sub/issues/481) | Evals | Multilingual OCR gate and pack performance budgets | M7 |
| M12 | [#488](https://github.com/PeterShanxin/Meowcal-Sub/issues/488) | Sub 1 | Rebuild first-run Setup | M5, M10 |
| M13 | [#489](https://github.com/PeterShanxin/Meowcal-Sub/issues/489) | Sub 1 | Runtime Diagnostics record, attached to feedback | M9 |
| M14 | [#490](https://github.com/PeterShanxin/Meowcal-Sub/issues/490) | Receiver | Opt-in usage endpoint with daily rollups | M13 schema |
| M15 | [#491](https://github.com/PeterShanxin/Meowcal-Sub/issues/491) | Sub 1 | Usage statistics opt-in, disclosure and upload | M12, M13, M14 |
| M16 | [#492](https://github.com/PeterShanxin/Meowcal-Sub/issues/492) | Tools | Adoption Dashboard | M14 |
| M17 | Sub 2 [#229](https://github.com/PeterShanxin/Meowcal-Sub-2/issues/229), [#230](https://github.com/PeterShanxin/Meowcal-Sub-2/issues/230), [#231](https://github.com/PeterShanxin/Meowcal-Sub-2/issues/231) | Sub 2 | Consume the registry, recognizer packs and diagnostics | M2, M7, M13 schema |
| M18 | [#493](https://github.com/PeterShanxin/Meowcal-Sub/issues/493) | Sub 1 | Release gate: upgrade, no re-download, no regression | all Sub 1 items, Sub 2 #230 |

```text
M1 ───────────────────────────────────────────────────────┐
M2 ─> M3 ─┬─> M4                                          │
          ├─> M5 ─┬─────────────┐                         │
          └─> M6  │             │                         │
M7 ─> M11 ─┬─> M9 ┴─> M10 ─> M12 ─> M15                   ├─> M18
           │    └─> M13 ─> M14 ─┬─> M15                   │
           └─> M8               └─> M16                   │
M2, M7, M13 ─> M17 (Sub 2) ───────────────────────────────┘
```

### Order

1. **Foundations:** M1 lands first and alone. M2 and M7 proceed in
   parallel in Core. M11 measures a named Core candidate as soon as M7 can load
   a pack; the Core release that consumers pin contains only reader mappings
   with recorded results. Later language batches repeat candidate → gate →
   release → pin.
2. **Translation targets:** M3, then M4, M5 and M6 in parallel. These ship in a
   Sub 1 release without any OCR change, after M4's distinguishing translation
   checks and M6's rendering checks pass for each newly exposed target. Each
   new source language still waits for its reader.
3. **Recognition:** M9 routes the eight shipping sources and the 14 x64
   passes in the [M11 results](../evidence/2026-12-12-ocr-reader-intervals-x64.md).
   Shipping the new sources requires a Core release containing those catalog
   entries and a consumer pin. M10 covers Settings. M8 follows independently.
4. **Setup:** M12 after the picker and the pack list exist.
5. **Diagnostics and usage:** M13, M14, then M15 and M16. M15 changes the
   privacy statement and the Store disclosure in the same pull request.
6. **Sub 2:** M17 after the Core release that contains M2 and M7.
7. **Release:** M18 on the final release candidate.

Each item is one or more pull requests of its own. Visible changes need fresh
native Windows evidence on both architectures where the issue says so.

## Common acceptance rules

These apply to every item in addition to its own criteria.

- Existing installations keep their model, runtime, packs, settings and
  language pair. No upgrade downloads a file that is already verified. Each
  phase that ships on its own repeats the upgrade check.
- No regression on the existing gates: subtitle evaluation, band gate, Core
  OCR performance budgets in [`CORE_PERFORMANCE.md`](../CORE_PERFORMANCE.md),
  and the manual native gate.
- New UI strings have English and Simplified Chinese messages and pass
  `npm run i18n:check`. User documents in both languages change in the same
  pull request.
- No item adds subtitle text, OCR text, screenshots, paths or machine
  identifiers to logs, diagnostics or uploads by default.

## Risks

- **Real-footage OCR quality.** The spike used synthetic frames. M11 must pass
  on real subtitles, through the whole application path, before a language is
  offered or a reader replaced.
- **Windows OCR coverage.** The fallback list is unverified; M9 measures it on
  a clean Windows install before shipping any fallback claim.
- **Download host.** Packs come from Hugging Face, as the HY-MT model does
  today. A user who cannot reach it cannot install a pack; the embedded v6
  languages keep working.
- **Translation quality per pair.** HY-MT quality varies by pair. M4 checks
  output shape, script and distinguishing variants, not overall quality.
  Quality claims need their own evaluation.
- **Privacy promise.** M15 changes a public promise. It must update every
  statement and the Store disclosure together, or not ship.
