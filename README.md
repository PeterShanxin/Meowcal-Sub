<h1 align="center">Meowcal Sub</h1>

<p align="center">
  <strong>Translate the subtitles already on your screen.</strong><br>
  On-device OCR and AI translation for Windows 10 22H2 and Windows 11.
</p>

<p align="center">
  <a href="https://github.com/PeterShanxin/Meowcal-Sub/releases/latest"><img alt="Latest application release" src="https://img.shields.io/github/v/release/PeterShanxin/Meowcal-Sub?label=release"></a>
  <img alt="Windows 10 22H2 and Windows 11, x64 and ARM64" src="https://img.shields.io/badge/Windows%2010%2022H2%20%7C%2011-x64%20%7C%20ARM64-52627a">
  <a href="LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-52627a"></a>
</p>

<p align="center">
  <a href="#download"><strong>Download for Windows</strong></a>
  &nbsp;·&nbsp; <a href="#quick-start">Quick start</a>
  &nbsp;·&nbsp; <a href="https://meowcal.shanxin.dev/">Website</a>
  &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
  &nbsp;·&nbsp; <a href="https://github.com/PeterShanxin/Meowcal-Sub/issues/new/choose">Report a problem</a>
</p>

<p align="center">
  <img src="docs/assets/hero.svg" width="1200" alt="Meowcal Sub: fully local subtitle translation, privacy and zero cost. The current English Home interface appears on the right.">
</p>

**Meowcal Sub** (妙影 in Chinese, sometimes written MeowcalSub) is a free,
open-source Windows app that translates on-screen subtitles on your PC.

Draw a box around the original subtitles in your video. Meowcal Sub reads that
area, translates the text locally, and puts the translation in a floating
overlay. No subtitle file, cloud account, or API key is needed for normal use.

> **Screen text, not speech.** The video needs visible subtitles. Meowcal Sub
> does not listen to audio or generate captions for a video without on-screen text.

<p align="center">
  <img src="docs/assets/hero.gif" width="1040" alt="Animation: the user draws a box around Japanese subtitles in a video. Meowcal Sub reads the box and shows English subtitles below it. A second video changes from Korean to Chinese.">
</p>

<p align="center"><a href="https://github.com/user-attachments/assets/58fbac67-9032-42e2-8d4d-8e4df6c01e59">Watch the launch film</a></p>

## Download

- **[Microsoft Store](https://apps.microsoft.com/detail/9NNK2X23VLWT): stable channel.** Versions go through Store certification, and updates are delivered automatically.
- **GitHub installer: newest updates first.** Choose the x64 or ARM64 installer below.
- **Portable ZIP: no installation.** Extract the ZIP and run the app.

**Public beta · v0.20.1** — [release notes and all files](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.20.1).

| Your PC | Installer |
| --- | --- |
| Intel or AMD Windows PC | **[Download x64 (.exe)](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_x64-setup.exe)** |
| Snapdragon or other Windows on ARM PC | **[Download ARM64 (.exe)](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_arm64-setup.exe)** |

Portable ZIP (extract and run): [x64](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_x64-portable.zip) · [ARM64](https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.20.1/Meowcal.Sub_0.20.1_arm64-portable.zip).

Mainland China mirror: installer [x64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_x64-setup.exe) · [ARM64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_arm64-setup.exe), portable [x64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_x64-portable.zip) · [ARM64](https://dl.shanxin.dev/meowcal-sub/v0.20.1/Meowcal.Sub_0.20.1_arm64-portable.zip), [`SHA256SUMS.txt`](https://dl.shanxin.dev/meowcal-sub/v0.20.1/SHA256SUMS.txt). Same signed files as GitHub; use them when GitHub is slow or unreachable.

MSI installers and `SHA256SUMS.txt` are on the release page. For newer versions,
use [the latest application release](https://github.com/PeterShanxin/Meowcal-Sub/releases/latest).
You do not need to install Rust, Node.js, or Meowcal Core separately to use the app.

**Engine requirements:** at least **8 GiB of system RAM reported by Windows**
and **3 GiB free on the engine installation drive**. These are setup checks,
not a guarantee of smooth performance; leave headroom for your video player.

**Windows 10:** from v0.16.1, Windows 10 22H2 (build 19045) is supported. On Windows 10, a yellow border appears around the
screen while Meowcal Sub reads subtitles. This is a Windows limitation and does
not affect recognition.

The translation model takes about **1.1 GB**. Allow additional space for caches
and retained versions. The built-in PP-OCRv6 reader needs no Windows language.
Windows OCR requires the Windows recognition language for your original subtitles.

**Unreleased · First setup.** The installer includes the base translation runtime.
Choose the original and translated languages first. The downloads page preselects
only the missing reader for your source. You can add other packs or select them all.
Eligible PCs can also install optional acceleration components.

**Windows may show an unknown-publisher warning.** The standalone GitHub installers are not
Authenticode-signed. Download only from this repository and compare the file's
SHA-256 with the release checksums; do not disable Windows security globally.
[Installation and checksum help →](docs/USAGE.md#installation)

## Quick start

**App language:** In **Settings → General → App language**, choose
**System default**, **English**, or **简体中文**. The choice applies immediately
and is saved independently of subtitle languages. The steps below use the English
interface. See [App language](docs/USAGE.md#app-language).

1. **Set up translation.** Open the app and complete the guided setup. Choose
   the original subtitle language and the language you want to read on Home after
   setup installs and tests the engine.
2. **Start translation.** Move the app window onto the screen playing the
   video and choose **Start translation**. Meowcal Sub finds the subtitles on the
   screen. To choose the area yourself, turn off **Find subtitles
   automatically**, choose **Select subtitle area**, and draw a box around the
   original subtitles, not the whole video.
3. **Watch.** Read the floating translation overlay. Use **Subtitle style** for
   text size and a Dark or Light plate; use **Exit translation** or
   **Stop translation** when you are done.

![Workflow diagram: select visible subtitles, read them with on-device OCR, translate with local HY-MT, and show a floating overlay.](docs/assets/architecture.svg)

[Setup, troubleshooting, and frequently asked questions →](docs/USAGE.md)

**Unreleased · 36 translation targets.** You can translate into Simplified Chinese, Traditional Chinese, Japanese, Korean, English, Spanish, French, German, Arabic, Bengali, Burmese, Cantonese, Czech, Dutch, Filipino, Gujarati, Hebrew, Hindi, Indonesian, Italian, Khmer, Malay, Marathi, Persian, Polish, Portuguese, Russian, Tamil, Telugu, Thai, Tibetan, Turkish, Ukrainian, Urdu, Uyghur or Vietnamese. Translation quality varies by language pair. Kazakh and Mongolian are available as subtitle sources only. HY-MT does not yet write them reliably in Cyrillic.

**Unreleased · 22 subtitle sources.** The built-in reader handles Simplified and Traditional Chinese, Japanese, English, Spanish, French, German, Czech, Dutch, Filipino, Indonesian, Italian, Malay, Polish and Portuguese. Automatic prefers the installed Korean pack and tries Windows OCR if the pack is unavailable. Compatibility keeps Windows OCR. Kazakh and Mongolian share a Cyrillic reader download. Russian and Ukrainian share another. Tamil and Thai each have their own download. [x64 reader results](docs/evidence/2026-12-12-ocr-reader-intervals-x64.md)

## Made for watching

<p align="center">
  <img src="docs/assets/screenshot-overlay.png" width="720" alt="Meowcal Sub on a demo scene: the English subtitle “The last ferry leaves before sunrise.” with its Chinese translation in the floating overlay below it.">
</p>

| What you need | What Meowcal Sub does |
| --- | --- |
| Translate visible subtitles without finding a separate subtitle file | Reads the subtitle areas on your screen with the built-in PP-OCRv6 recognizer, or Windows OCR if you choose it. |
| Keep captured and translated words off cloud services | Runs OCR and Tencent HY-MT translation on your PC. |
| Read the translation without leaving the video | Shows an always-on-top overlay with adjustable text size and a Dark or Light plate. |
| Translate readable text beyond subtitles | **Translate any text** in Settings relaxes the subtitle-only filter. It is off by default. |
| Keep the local engine working | Guided setup, integrity checks, engine repair, and signature-verified in-app updates. |

**Know the limits.** Each session translates one screen: the screen containing
the app when you start. Moving the app during translation
keeps that screen selected. Stop and start again to switch screens. A changed
or disconnected capture screen stops translation and requires a new start.
Recognition depends on the source language,
text clarity, and what screen capture can actually see. Stylized fonts,
fast-changing text, and protected video can cause missing or incorrect results.
Translation is not instant or error-free; speed depends on your PC and the text.

With the upcoming Core, Automatic measures two short translations on each eligible local backend. On supported Snapdragon PCs, Start offers the optional accelerator once. Settings shows the measured choice and lets you recalibrate.

**Automatic tests the translation hardware available on your PC.** Windows x64 can use a compatible Vulkan GPU. On supported Snapdragon PCs, Meowcal can also use the optional NPU component. Choose **Settings → Translation → Profile → Compatibility** to use the CPU.
[Compatibility details →](docs/USAGE.md#how-does-gpu-support-differ-by-architecture)

## Privacy, without the fine-print surprise

| Stays on your PC | Uses the network |
| --- | --- |
| Capture of the selected region, OCR, translation inference, and the overlay | Engine/model setup or repair downloads, subtitle reader packs you choose to download, Windows recognition-language installation when needed, application update checks/downloads, feedback you send, optional usage statistics, and optional cloud AI name recognition |

Capture, recognition, and translation run locally. The feedback form previews what will appear in your public GitHub issue, including Markdown, inline screenshots and files you choose to share. The app and Windows versions are included unless you clear them. Selected private attachments and diagnostics are encrypted for maintainers; the service deletes its encrypted copy 30 days after the issue closes.

**Cloud AI name recognition is off by default (upcoming release).** Under **Settings → Translation → Names**, you can turn on **Improve name recognition with cloud AI** (beta) with your own API key from OpenAI, Anthropic, DeepSeek, Google Gemini or another OpenAI-compatible service. While it is on, recent subtitle lines go to that provider, under its terms and billing. With **Translate any text** on, that is any text read in the selected region. The key is kept in Windows Credential Manager, not in the settings file.

**Usage statistics.** Off until you turn them on. From v0.20.1, the last page of Setup asks with two buttons, and either one finishes Setup. If you updated without sharing, Home asks once more and never again. If you already share, the upcoming release shows one line on Home about what the statistics gain. Choose **Agree** to include it. Until you do, the app keeps sending only what you agreed to before. v0.20.0 cannot send statistics. In **Settings → Privacy**, choose **Usage details** to see what is sent and how it is stored. The counts help us decide which languages, readers and reliability issues to work on first.

- **What counts.** Only completed translation sessions started after your latest opt-in count. In v0.18.2 and earlier, sessions with logging **Off** do not count. From v0.19.0 they count too, but only from memory: the app saves no session record, and closing the app discards counts it has not sent. At startup the app removes records older than seven days.
- **What leaves your PC.** At most once every 24 hours, the app sends counts by app version, processor architecture, language pair, recognition profile and how it was chosen, reader used, translation hardware, first reason for switching readers and delay range. For each of [six types of problems](docs/USAGE.md#usage-statistics), a session counts at most once. If you turn sharing on in v0.20.1 or later, it also sends the UTC report date and whether the report, and each type of problem, is the first that day or month. If you turn sharing on in the upcoming release, or choose **Agree** there, it also sends how many subtitle lines were translated, recovered by a retry or missed and why, and the theme in use. Active-device counts are estimates: lost reports, reinstalling or turning sharing back on can affect them. Summaries exclude subtitles, translations, screenshots, logs, personal details and device or installation IDs.
- **What the service keeps.** Each summary includes a format version and a random ID. The receiver uses your IP address to limit requests, discards the summary body and stores no IP address in its statistics database. It keeps the ID for eight days to avoid counting retries twice. It keeps totals long term, and daily totals in the earlier format for 13 months.
- **Later changes.** From the upcoming release, once you turn sharing on or choose **Agree**, Home announces a change to these anonymous statistics before it takes effect, and you can turn sharing off right there. This covers only counts, times and settings. Subtitle text, screenshots, video titles and anything that identifies you or your device would need your separate consent.
- **How to stop.** Turn off sharing in **Settings → Privacy** to cancel pending sends. This leaves local records available for feedback until they expire. It cannot withdraw counts already received. Turning sharing back on skips older sessions.

Production logs record support codes, timings, and counts, not subtitle text by default.
The Local logs setting can opt into Verbose capture images, OCR text,
and translations stored only on this PC, capped at 256 MiB. Treat those files as private.
Once the engine and recognition language are installed, OCR and translation
can run offline; online video playback may still need its own connection.

Update checks run on app startup at most once a day, or when you choose
**Settings → About → Check for updates** (**Settings → Engine and updates** in
released versions). An application update is
not downloaded until you start it. Updater signature verification is separate
from Windows publisher signing; it does not remove the installer warning above.

## More Meow tools

Small tools for watching, understanding, and building, each with a focused task.

| Project | Choose it for |
| --- | --- |
| **[Meowcal Sub](https://github.com/PeterShanxin/Meowcal-Sub)** | Direct screen-subtitle capture and local translation — this app. |
| **[Meowcal Sub 2](https://github.com/PeterShanxin/Meowcal-Sub-2)** | Subtitle search and playback-aligned subtitle sessions. |
| **[MeowWatch](https://github.com/PeterShanxin/MeowWatch)** | Watching together with synchronized playback and floating chat. |
| **[Meowcal Core](core/README.md)** | The shared, versioned OCR and local translation runtime for developers; its source lives in this repository. |

Sub 2 is a separate workflow, not a required upgrade for Sub 1. Core is
infrastructure, not another app you need to install manually.

## Under the hood

Tauri 2 and Rust provide the desktop shell. [Meowcal Core](core/README.md) owns
OCR (PP-OCRv6 or Windows OCR) and the managed HY-MT engine; the app owns capture, subtitle
filtering, translation policy, and presentation. Both Windows x64 and ARM64
installers are published here.

See the [architecture](docs/ARCHITECTURE.md),
[Core design decision](docs/adr/0004-versioned-meowcal-core.md), and
[Core performance evidence](docs/CORE_PERFORMANCE.md). Those measurements describe
specific test conditions, not a universal end-to-end subtitle latency guarantee.

## Documentation

| Document | Read it for |
| --- | --- |
| [User guide](docs/USAGE.md) · [Installation](docs/USAGE.md#installation) · [FAQ](docs/USAGE.md#frequently-asked-questions) · [Troubleshooting](docs/USAGE.md#when-something-does-not-look-right) | Settings, what the app is doing, troubleshooting, logs, and safe problem reports |
| [Release notes](docs/releases/) | What each published version changed |
| [Architecture](docs/ARCHITECTURE.md) | Data flow, subtitle queue and timing, recovery, and storage |
| [Contributing](CONTRIBUTING.md) | Building, testing, and proposing changes |
| [Agent guide](docs/AGENT_GUIDE.md) | The working contract, quality bar, and documentation rules |
| [Evaluation](evals/README.md) | Validation layers and measurement method |
| [Meowcal Core](core/README.md) | Core's API and storage contract |

The user guide covers v0.12.1. Architecture, contributor, and
evaluation documents follow the `main` branch.

## Help and contribute

[Report a bug or suggest an improvement](https://github.com/PeterShanxin/Meowcal-Sub/issues/new/choose).
Include the app version, Windows build, architecture, and a non-private
reproduction. Do not post captured subtitle text, private screenshots, or raw
logs containing them. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

For development, start with [CONTRIBUTING.md](CONTRIBUTING.md) and the
[agent guide](docs/AGENT_GUIDE.md). From a prepared Windows checkout:

```powershell
.\scripts\verify.ps1
.\dev-tauri.cmd
```

Browser-only development is available through `.\dev-browser.cmd`; it does not
validate native capture, OCR, overlays, or installers. Intentional contributions
are governed by the [CLA](CLA.md).

## License

Community source: **[AGPL-3.0-only](LICENSE)**. See the
[application notice](LICENSE-NOTICE.md). Using the public project under AGPL does
not require a paid license; commercial licensing is available for organizations
that require different terms.

The translation model has separate [license and usage terms](LICENSE-NOTICE.md#separately-downloaded-translation-model).
[Name and logo use](TRADEMARKS.md) is separate too.
