# HY-MT translation targets on Windows x64, 2026-12-11

The picker offered 38 targets and eight sources. English-to-Indonesian worked through native screen capture, recognition, translation and the overlay. The all-target CPU check **failed**. The pinned model missed the requested writing system on four of 76 initial translations. It also returned Simplified Chinese on the forced Traditional Chinese retry.

## Build and method

The baseline was checkout `a82d8718438c4961d1c2a836be55602f3cc31522`. The tested application and evaluator were debug checkout builds of `d8d6bf2c3d73a95e3287e6b9fd872be15bc784f5` without debug symbols. The bilingual picker screenshots came from bundled Chromium. The separate native run used the Windows application and WebView2. Both builds used the release-locked Windows x64 Core 0.3.0 and its managed HY-MT1.5-1.8B-Q4_K_M. A scratch installation verified a copy of the previously downloaded model. The scratch model and runtime were removed after testing.

The machine had an Intel Core Ultra 7 255HX, 31.3 GiB RAM, Windows 11 build 26300, a 2560 × 1440 display at 125%, Intel Graphics driver 32.0.101.8132 and NVIDIA GeForce RTX 5060 Laptop driver 32.0.16.2140. The target test explicitly requested and confirmed CPU inference. The native test used CPU-only translation and the embedded PP-OCRv6 English reader.

The evaluator checked both the target set and source readability against the running Core. A separate warmup passed in 271 ms. Each of 38 targets then received two authored sentences. Normal and corrective requests used the application's prompt and sampling settings. Time covers prompt construction through receipt of the model answer. It excludes engine startup, OCR and display. A clean stop means the engine reported `stop`. The smoke test additionally requires a majority of letters in the expected script, an accepted subtitle within the length limits, at most two lines, and text different from the source. Seven cue-1 corrective prompts ran by design. Four more ran after an actual wrong-language rejection. No result was discarded. See the [reproduction instructions](../../evals/README.md#all-translation-targets) and the [machine-readable measurements](2026-12-11-hy-mt-targets-x64.json).

## CPU results

Counts below refer to the two first attempts. The retry column reports every extra request with its cue number. A dash means the runner did not send a retry. All retries met the length limit.

| Target | Script | Script OK / 2 | Length OK / 2 | Clean stop / 2 | First attempts, ms (1 / 2) | Corrective prompt (cue, result, ms) |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Chinese (Simplified) (`zh-Hans`) | Hans | 2 | 2 | 2 | 496 / 489 | 1 pass 520 |
| Chinese (Traditional) (`zh-Hant`) | Hant | 2 | 2 | 2 | 903 / 460 | 1 wrong variant 739 |
| Cantonese (`yue`) | Hant | 2 | 2 | 2 | 836 / 861 | — |
| English (`en`) | Latn | 2 | 2 | 2 | 443 / 392 | 1 pass 593 |
| Japanese (`ja`) | Jpan | 2 | 2 | 2 | 690 / 801 | — |
| Korean (`ko`) | Kore | 2 | 2 | 2 | 918 / 687 | — |
| Spanish (`es`) | Latn | 2 | 2 | 2 | 829 / 410 | 1 pass 582 |
| French (`fr`) | Latn | 2 | 2 | 2 | 478 / 559 | — |
| German (`de`) | Latn | 2 | 2 | 2 | 742 / 560 | — |
| Portuguese (`pt`) | Latn | 2 | 2 | 2 | 479 / 494 | 1 pass 450 |
| Italian (`it`) | Latn | 2 | 2 | 2 | 2933 / 574 | — |
| Dutch (`nl`) | Latn | 2 | 2 | 2 | 446 / 408 | — |
| Czech (`cs`) | Latn | 2 | 2 | 2 | 553 / 462 | — |
| Polish (`pl`) | Latn | 2 | 2 | 2 | 464 / 437 | — |
| Turkish (`tr`) | Latn | 2 | 2 | 2 | 427 / 414 | — |
| Vietnamese (`vi`) | Latn | 2 | 2 | 2 | 485 / 454 | — |
| Malay (`ms`) | Latn | 2 | 2 | 2 | 840 / 626 | 1 pass 901 |
| Indonesian (`id`) | Latn | 2 | 2 | 2 | 1268 / 613 | 1 pass 721 |
| Filipino (`fil`) | Latn | 2 | 2 | 2 | 442 / 463 | — |
| Russian (`ru`) | Cyrl | 2 | 2 | 2 | 353 / 396 | — |
| Ukrainian (`uk`) | Cyrl | 2 | 2 | 2 | 396 / 560 | — |
| Kazakh (`kk`) | Cyrl | 1 | 2 | 2 | 415 / 990 | 2 wrong script 813 |
| Mongolian (`mn`) | Cyrl | 0 | 2 | 2 | 1638 / 1813 | 1 wrong script + no clean stop 3621, 2 wrong script 3263 |
| Arabic (`ar`) | Arab | 2 | 2 | 2 | 450 / 547 | — |
| Persian (`fa`) | Arab | 2 | 2 | 2 | 449 / 618 | — |
| Urdu (`ur`) | Arab | 2 | 2 | 2 | 874 / 693 | — |
| Uyghur (`ug`) | Arab | 2 | 2 | 2 | 973 / 629 | — |
| Hebrew (`he`) | Hebr | 2 | 2 | 2 | 519 / 745 | — |
| Thai (`th`) | Thai | 2 | 2 | 2 | 535 / 688 | — |
| Hindi (`hi`) | Deva | 2 | 2 | 2 | 900 / 731 | — |
| Marathi (`mr`) | Deva | 2 | 2 | 2 | 765 / 970 | — |
| Bengali (`bn`) | Beng | 2 | 2 | 2 | 882 / 741 | — |
| Gujarati (`gu`) | Gujr | 2 | 2 | 2 | 1184 / 952 | — |
| Tamil (`ta`) | Taml | 2 | 2 | 2 | 1170 / 1000 | — |
| Telugu (`te`) | Telu | 2 | 2 | 2 | 1121 / 1207 | — |
| Khmer (`km`) | Khmr | 2 | 2 | 2 | 2083 / 1881 | — |
| Burmese (`my`) | Mymr | 2 | 2 | 2 | 2080 / 1643 | — |
| Tibetan (`bo`) | Tibt | 1 | 2 | 2 | 800 / 1121 | 1 pass 1109 |

| Attempts | Passed all checks | Script OK | Length OK | Clean stop | p50 / p95 / maximum, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| First | 72/76 | 72/76 | 76/76 | 76/76 | 629 / 1,881 / 2,933 |
| Corrective | 7/11 | 8/11 | 11/11 | 10/11 | 739 / 3,621 / 3,621 |
| All, excluding warmup | 79/87 | 80/87 | 87/87 | 86/87 | 688 / 2,080 / 3,621 |

Timing percentiles in this table use nearest rank. Full success on both sentences and every applicable retry was observed for 34 of 38 targets. Two examples per target measure a small sample of writing systems and output shape. They cannot establish translation accuracy across all language pairs.

## Distinguishing examples and recovery

- Both ordinary Simplified and Traditional Chinese answers used the authored variant markers (bicycle/door, book/wind). The Simplified retry passed. The Traditional retry used the Simplified forms. Its script and length measures passed because both variants use Han. Only the variant check caught this error.
- Indonesian, Malay and English each passed both ordinary cues and their forced retry. The bicycle cue separated Indonesian *sepeda*, Malay *basikal* and English *bicycle*. The shoes cue separated *sepatu*, *kasut* and *shoes*, including inflected uses. The Spanish and Portuguese answers and their retries used the expected words for key and red. Review found gender agreement errors on the owl cue, even where the language-specific words were correct.
- Both Kazakh and Mongolian declare `Cyrl` in the pinned catalog. Kazakh cue 2 returned Arabic script on both attempts. Cue 1 passed the script check but read as Russian. Both ordinary Mongolian answers used Myanmar script. Both corrective answers switched to traditional Mongolian script and the engine did not report a clean stop for cue 1. The first Tibetan answer mixed Indic scripts, then the corrective answer used Tibetan. The retry establishes script recovery only.
- An earlier exploratory run on the same inputs had 76/83 passing attempts. It exposed three valid Malay answers rejected by the old length limit. After adjusting the Chinese-source expansion budget for new targets, all three Malay attempts passed. Traditional Chinese retry and Kazakh/Mongolian script failures appeared in both runs. Scratch-only experiments with script names, endonyms, different source languages and examples did not consistently produce Kazakh or Mongolian in Cyrillic. Pinned Core also rejected a decoder grammar option. These experiments did not change the production request or the catalog.

## Existing subtitle checks and native Indonesian

The fixed subtitle suite passed 39/39 deterministic checks both before and after. A single warmed live pass accepted all 11 translated cases and filtered one source at each revision. The baseline warmup took 64 ms and the final warmup 59 ms. Baseline p50/p95/maximum was 81/183/183 ms, compared with 73/116/116 ms after the change. Both runs used the legacy evaluator's managed engine selection. It does not report the actual accelerator. Both stayed below the 800/1,800 ms reference thresholds. The deterministic real-time policy replay also passed.

The Windows application selected Indonesian in its real Home picker. Automation set a capture rectangle through the app command, then played each authored band fixture for 120 seconds at normal speed with repeat off. A native overlay listener collected display events. A screenshot of the real overlay confirmed that a translated Indonesian line was visible.

| Native authored fixture | Correctly admitted / translated | Capture-to-translation p50 / p95 / maximum, ms | Gate result |
| --- | --- | ---: | --- |
| Equal-width dialogue | 30/30 and 30/30 | 825 / 1,382.75 / 1,410 | Passed, with zero unmatched events |
| Negative band and recovery | 5/5 and 5/5 | 903 / 1,138.8 / 1,149 | Failed on credits |

The negative run had zero admissions during blanks, 0/163 watermark frames and 0/210 timer frames after warmup. It admitted 48/82 credit frames. Coverage met the fixture threshold for every negative segment. The fixture documents that the current fast-dialogue policy admits credit names. The exclusion criterion remains active. There was no matched pre-change negative-band run. See the [native fixture contract](../../evals/band-gate/README.md).

Three hardware-backed release-mode OCR pack tests passed against the local spike fixtures. The Korean pack matched 9/10 lines, compared with 0/10 from the embedded reader on those Korean images. At two threads, crop median/p95 was 19.30/23.89 ms for the Korean pack and 16.74/18.79 ms for the embedded reader. Both revisions use the same pinned Core. The separate pre-Core versus current Windows OCR benchmark, an installed-package upgrade, manual region selection, long real-media playback and ARM64 hardware were not tested. Only English-to-Indonesian was exercised through native capture and presentation.
