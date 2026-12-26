# Contributing to Meowcal Sub

**By intentionally submitting a contribution to this project, you agree to the
[Contributor License Agreement](CLA.md) for that contribution.**

Meowcal Sub is a Windows desktop application for private, local subtitle
translation. It is an AGPL-3.0-only community project. The approved product
direction is a Tauri 2/Rust application, a curated Tencent HY-MT engine, and OCR
in Meowcal Core: PP-OCRv6 by default, with Windows OCR when the user selects it
or the source language is Korean
([ADR-0007](docs/adr/0007-embedded-pp-ocr-recognizer.md)). It is not a general
local-model frontend.

Read these documents before changing the repository:

1. [`LICENSE`](LICENSE) and [`CLA.md`](CLA.md) for the community license and
   the contributor grant;
2. [`docs/AGENT_GUIDE.md`](docs/AGENT_GUIDE.md) for the working contract;
3. [`docs/CODING_STANDARDS.md`](docs/CODING_STANDARDS.md) for code and test rules;
4. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
   [`docs/MAINTAINABILITY_BASELINE.md`](docs/MAINTAINABILITY_BASELINE.md) for
   current ownership and enforced ratchets;
5. [`docs/CHANGE_CONTRACT.md`](docs/CHANGE_CONTRACT.md) for commit, version, and
   pull request rules;
6. [`docs/adr/README.md`](docs/adr/README.md) for accepted cross-cutting
   decisions and the ADR template;
7. current source, tests, and workflows for live behavior.

Historical documents under `docs/plans/` and `docs/archive/` provide context.
They are not normative and cannot override accepted ADRs or current guidance.

## Windows prerequisites

- Windows 11 is the main development target. The app also supports Windows 10
  22H2 (build 19045); there the capture border stays visible, so check capture
  changes on both when you can.
- Git and PowerShell 7.
- Rust stable with `rustfmt` and `clippy`.
- Node.js 24 and npm 11. The supported major versions are declared in
  `package.json` and `.node-version`.
- Visual Studio with Desktop development with C++ and the Windows SDK. Build
  Tools, Community, Professional and Enterprise all work, and the installation
  does not have to be on `C:`.

Both Windows ARM64 and x64 are in scope. `dev-tauri.cmd` discovers the installed
Visual Studio with `vswhere` and initializes it for the architecture of the host
it runs on, so ARM64 and x64 contributors both use the same launcher.

`scripts\dev-environment.ps1` makes those decisions and can be run on its own to
see what the launchers will use:

```powershell
pwsh -NoProfile -File scripts\dev-environment.ps1
```

It prints `MEOWCAL_RESOLVED_*` lines. Those names are deliberately not the
variables they become: the launchers clear them first, so a failed resolution
cannot be mistaken for a `CARGO_TARGET_DIR` or `MEOWCAL_VSDEVCMD` the shell was
already carrying.

Rust build output goes to `%LOCALAPPDATA%\meowcal-sub\cargo-build` by default,
which keeps it out of a OneDrive-synced checkout without naming a volume that a
given machine may not have. To build somewhere else - a faster disk, or an
existing build cache you want to keep - set `MEOWCAL_CARGO_TARGET_DIR`. An
explicit `CARGO_TARGET_DIR` overrides both.

## Linux development and test target

Linux is a development/CI target, not a supported product platform. Windows
remains authoritative for native capture/OCR, WebView2, selector/overlay/tray,
engine process integration, installers, and updates. Linux produces no release
artifacts. PRs crossing those boundaries still need the relevant Windows evidence.

On Ubuntu 24.04, install Node.js 24/npm 11 and Rust stable with `rustfmt` and
`clippy`, then install the native build and Chromium prerequisites once:

```bash
sudo apt-get update
sudo apt-get install --yes build-essential pkg-config libssl-dev
rustup component add rustfmt clippy
npm ci --ignore-scripts
npm exec -- playwright install-deps chromium
```

From a fresh checkout with those prerequisites, run:

```bash
bash scripts/verify-linux.sh
```

The command installs the locked npm graph and pinned Playwright Chromium, then
fails on any failing check. It needs package-registry/browser-download access,
but no model downloads, Windows services, release credentials, or display server.
The first-setup fault drill runs against a server on this machine only.
Missing tools/development headers and browser dependencies are errors, not skips.
Use `backend` or `frontend` as the optional argument for focused iteration; only
the default `all` run covers the complete Linux target. `docs` runs only the
documentation checks and the unit tests that read documents; CI uses it for
documentation-only pull requests.

| Existing verification surface | Linux coverage | Windows authority |
| --- | --- | --- |
| Core crate | Locked Clippy and all-target tests; real protocol process, framing, leases, integrity and storage tests | Native OCR, GPU/model execution, job objects, Windows filesystem semantics |
| Application library | Original source and unit tests for OCR corruption/stability/recent lines, pacing, repeat policy, eligibility and HTTP ports via `scripts/linux-app-tests.rs` | Full Tauri library and command contract tests |
| Tauri shell | Rust formatting only; no Linux compile claim | Compile, link, commands, WebView2, native windows and lifecycle |
| Frontend | Formatting, lint, types, production web build, coverage-enforced unit tests | Same checks plus native WebView2 behavior |
| Browser | Real served main/setup pages with the backend offline; navigation and failure presentation in Chromium | Existing `test:browser` runs the real browser-to-Rust bridge |
| Repository checks | Version sync, docs links, workflow policy, maintainability, feedback receiver lint, dependency audit and Linux gate contracts | PowerShell verification, packaging, upgrade and environment contracts |
| Release/installer/update | Not run | Windows packaging/preflight and manual validation |

Core's Linux build explicitly rejects native OCR with
`OCR_UNSUPPORTED_PLATFORM`; its existing preflight rejects Windows engine use.
Neither an empty OCR result nor a successful native operation is simulated.
The application harness imports the same production files and their unit tests;
it does not compile the Tauri composition root or replace the full Windows suite.

For visual iteration, `npm run dev:browser` serves the actual UI without starting
Windows services. Expect **Backend offline** until a real backend is available.
`npm run test:browser:linux` exercises that offline state; it does not establish
working translation, persisted backend settings, or native capture.

## Build modes and user data

The Tauri identifier selects config, WebView data, and the Core profile. The
Rust build profile selects the session log folder. Choose the command by the
data it is allowed to touch:

| Command | App build | Config and WebView data | Core profile and storage | Session logs |
| --- | --- | --- | --- | --- |
| `.\dev-tauri.cmd` | debug app, release Core | `com.meowcal.sub.dev` | `development`, Core built from `core/` | `%APPDATA%\com.meowcal.sub.dev\logs` |
| `npm run tauri:dev -- --release` | release | `com.meowcal.sub.dev` | `development`, Core built from `core/` | `%APPDATA%\com.meowcal.sub\logs` unless `MEOWCAL_LOG_DIR` is set |
| `.\dev-browser.cmd` | debug HTTP backend | `%APPDATA%\com.meowcal.sub.dev\config.json` | the build fetches the reviewed Core release named by `config/meowcal-core.lock.json` | console |
| `npx tauri build`, `.\scripts\build-package.ps1`, or their executables | release | `com.meowcal.sub` (production) | `production` | `%APPDATA%\com.meowcal.sub\logs` |

Core storage defaults to `%LOCALAPPDATA%\Meowcal\Core\sub1\<profile>\<version>\<architecture>`.
Store builds use separate identifiers; see
[Store distribution](docs/STORE_DISTRIBUTION.md#updates-and-data).

- **UI iteration:** `.\dev-browser.cmd`. It proves presentation and the
  browser-to-Rust bridge only, never capture, OCR, overlay, or tray behavior.
- **Native development with real Core:** `.\dev-tauri.cmd`. It builds Core
  for the host architecture, then starts the debug app with
  the `core-source-candidate` feature, so the app runs the Core built from this
  checkout. Core is built in release mode; the app's own capture,
  preprocessing, and subtitle logic are debug builds.
- **Timing or CPU measurements:** use an optimized build with the development
  identifier. After `.\dev-tauri.cmd` has prepared Core once,
  run from a Visual Studio developer shell:

  ```powershell
  $env:MEOWCAL_LOG_DIR = Join-Path $env:APPDATA 'com.meowcal.sub.dev\logs-release'
  npm run tauri:dev -- --release
  ```

  Without `MEOWCAL_LOG_DIR`, a release-profile build writes its session logs to
  the installed application's log folder. Do not compare timings from a debug
  build with a release build.
- **Production packaging:** `.\scripts\build-package.ps1 -Architecture auto`
  creates installers. Validate them by installing the package (the release
  manual gate uses the `release-preflight` installer), not by starting the
  built executable from the checkout: that executable uses the production
  identifier and the installed application's config.

## Isolated work

Use one Git worktree per branch. Do not modify another task's checkout or reuse
its build processes. A typical setup is:

```powershell
git fetch origin
git worktree add ..\meowcal-my-change -b fix/my-change origin/main
Set-Location ..\meowcal-my-change
```

Preserve unrelated and untracked files. Stage explicit paths instead of the
entire worktree when unrelated changes are present.

## Verification

Run the authoritative repository gate from the root:

```powershell
.\scripts\verify.ps1
```

Use `-Stage Lint`, `-Stage Test`, or `-Stage Frontend` only for focused local
iteration. The default `All` stage is the Windows contributor handoff gate. Linux-only
contributors run the Linux target above and report hosted Windows CI separately. It runs
against your host architecture; CI additionally repeats the Rust lint and test
stages for the other shipped architecture, so a green local run is the handoff
bar rather than a promise that CI will agree. The frontend stage installs
the locked npm graph, checks formatting and lint, runs DOM-independent unit
tests, exercises browser mode against the real Rust HTTP backend, and audits
dependencies for high-severity vulnerabilities. It also enforces production
file ceilings, the frontend warning budget, and explicitly scoped coverage
floors.

Run `npm audit --audit-level=high` to audit the full npm lockfile.

Rust dependency resolution is locked by `src-tauri/Cargo.lock`; verification
uses `--locked`. Frontend dependency resolution is locked by
`package-lock.json`; verification uses `npm ci`.

The browser smoke starts its own frontend and backend on ports the operating
system has just confirmed are free, so it never needs 3000 or 3001 to be
available and never asks you to stop something else that holds them. To pin it
to a known address while debugging, set `MEOWCAL_FRONTEND_PORT` and
`MEOWCAL_HTTP_PORT`; `.\dev-browser.cmd` reads the same two variables and
defaults to 3000 and 3001.

### Interface translations and user documentation

Keep English and Simplified Chinese UI messages together in `src/i18n/`.
Use matching named placeholders in both languages, and keep captured subtitle
content and stable error codes out of the UI translation catalog. The
[interface-language architecture](docs/ARCHITECTURE.md#interface-language)
defines preference persistence and cross-window updates.

Update both README files and both user guides in the same pull request when
behavior or labels change. Run these focused checks before the full gate:

```powershell
npm run i18n:check
npm run docs:check
```

The checks detect missing translations, structural differences, stale link
destinations, and mismatched commands; reviewers still check meaning and natural
wording in both languages. Keep published behavior distinct from unreleased
features. Refresh affected real screenshots using the
[brand asset instructions](docs/assets/README.md). Developer and legal documents
may remain in English. The [agent guide](docs/AGENT_GUIDE.md#documentation-maintenance)
owns the complete maintenance rule.

## License and contributor agreement

Community source is licensed under the GNU Affero General Public License
version 3 only. See [`LICENSE`](LICENSE). Commercial licensing is available
for organizations that require terms outside AGPL-3.0.

Acceptance is submission-based: the CLA terms in effect when you intentionally
submit material for inclusion govern that contribution. You keep copyright in
your work. The CLA grants the project owner perpetual copyright and patent
licenses, including sublicensing and relicensing rights needed to offer
separately commercially licensed versions. Individuals and entities use the
same grant. Viewing, starring, or forking the repository, opening an issue, or
joining a discussion does not by itself accept the CLA. Commercial use of the
public project under AGPL-3.0 does not require payment.

Name and logo use is separate from the code license. See
[`TRADEMARKS.md`](TRADEMARKS.md). Report vulnerabilities privately; see
[`SECURITY.md`](SECURITY.md).

## Open distribution gates

The Tencent HY-MT model the app can download is under Tencent's community
license, not AGPL. Redistribution review of that upstream license remains
open (`distributionReview: requiredBeforeRelease` in
[`core/config/engine-manifest.v1.json`](core/config/engine-manifest.v1.json)). Do not
treat this repository going public as completing that gate.

## Continuous integration

The [product site](site/README.md) is built separately by
`.github/workflows/pages.yml`. Its pull request job builds the static pages;
only a push or manual run on `main` can deploy to GitHub Pages. Run
`node scripts/site/build.mjs` and `npm run test:frontend` when changing the
site. These checks supplement the application gate below.

Every pull request, including forks and Dependabot, is classified first.
Runtime, build, and workflow changes get the hosted Windows verify gate:
`windows-11-arm` runs the ARM64 lint, tests, and frontend/browser stage, and
`windows-2025` runs the x64 lint and tests. Those jobs install the toolchain and
run `scripts/verify.ps1`.
Documentation-only pull requests skip that Windows suite; Ubuntu wrappers keep
the required check names green. They are the merge gate. They use read-only
contents and pull-request permission and do not receive signing or
legacy-bridge secrets. Pushes to `main` always run the full Windows suite.

Windows release packaging is also GitHub-hosted, native per architecture:
`windows-2025` builds x64 and `windows-11-arm` builds ARM64. Those jobs hold the
updater signing key, so they run only when the GitHub actor is `PeterShanxin` or
`ianmeowmeow`, and they have no `pull_request` trigger at all. Host trust is
those named logins, not write access in general. A fork PR, Dependabot, or any
other login does **not** schedule them.

The **Change Contract** check stays on hosted Ubuntu.
`.github/workflows/linux.yml` also runs the Linux development target on
`ubuntu-24.04` for every PR and push to `main`, including forks. It uses read-only
permissions and supplements the Windows merge gates. Documentation-only pull
requests run its `docs` stage instead, and skip the hosted Store package
validation and CodeQL analysis. These workflows share one classifier,
`.github/workflows/verification-scope.yml`; a failed classification runs the
full suites.

The Linux job also runs the feedback receiver in workerd with local R2 and SQLite.
The hosted Windows frontend job exercises the feedback form in the native WebView2
window and stores its screenshots in the `feedback-native-windows-arm64` artifact.

`scripts/verify.ps1` is your local equivalent of the hosted gate. Windows contributors run it before
opening a pull request; Linux contributors run `scripts/verify-linux.sh` and rely
on the hosted Windows gate for the full application checks. See
[`docs/RELEASE_PACKAGING.md`](docs/RELEASE_PACKAGING.md) for the runner policy.

## Manual Windows validation

Automated tests do not prove screen capture, Windows OCR installation, overlay
placement, DPI behavior, runtime lifecycle, or installer behavior.

Any user-visible behavior change resets the relevant manual gate. Record:

- commit tested;
- architecture and Windows build;
- exact scenario;
- expected and observed result;
- logs, screenshots, or timings when relevant.

### Browser video and floating windows

Run this check for changes to overlay rendering, capture exclusion, or hit testing.

1. Use Chrome on Windows with graphics acceleration enabled. Apple TV playback
   reproduced the black or grey video in the maintainer's laptop test for
   [#401](https://github.com/PeterShanxin/Meowcal-Sub/pull/401); use it where
   available, or use another authorized browser fixture that reproduces on an
   affected build. No specific subscription or title is required.
2. For a fix, first confirm that the affected build reproduces the black or
   grey video in that setup. Then run the candidate with the same clip and
   playback segment, browser settings, display, and scaling. If the affected
   build no longer reproduces, report that limitation rather than calling
   the comparison a pass.
3. Test windowed and full-screen playback. While translation runs, move the
   pointer from the video onto the OCR frame, subtitle box, and translation
   island, then back. Confirm that the moving video stays visible. Check OCR
   resize, subtitle drag, island controls, and clicks outside the overlay.
4. YouTube in Chrome and Windows Photos did not reproduce the issue in the
   maintainer's laptop tests. Use them as optional comparison cases, not as
   substitutes for a browser scene that reproduces on an affected build. Do not
   infer a specific cause from which players were affected.

Record the App build, Windows build, browser version and graphics-acceleration
setting, player or fixture, display and scaling, and results for each playback
mode. State whether you observed the physical display or a stream. A translated
line in the log or an image that excludes the overlay does not prove this check.

Do not close a `gate:manual-validation` issue from unit tests alone.

## Reporting issues

Four forms cover reported work: bug report, feature request,
maintenance/refactor, and documentation. Each applies its own `type:` label, so
an issue starts correctly classified. They ask only for what triage actually
needs - version, Windows build and architecture, expected versus actual,
reproduction, scope and non-goals, and whether visible behavior changes.

Blank issues stay available. Most issues here are opened by the maintainer as
epics, waves, audits, and closeout records, and those fit no form; turning blank
issues off would tax the common case to tidy the rare one.

**Never paste captured subtitle text, screenshots of what you were watching, or
raw logs containing them.** This application reads text off your screen. Timings,
error codes, engine state, and file paths are the parts that help.

### Labels

Five dimensions, and nothing else:

| Prefix | Answers | Count |
|---|---|---|
| `type:` | `bug`, `feature`, `maintenance`, `docs` | exactly one; the form applies it |
| `area:` | which part of the system | one, or two when a change genuinely spans a boundary |
| `priority:` | `p0` blocks the primary user outcome or a release gate, `p1` important next-wave work, `p2` valuable follow-up | exactly one |
| `epic` | a parent issue coordinating bounded children | as needed |
| `gate:manual-validation` | cannot close without fresh manual Windows evidence | as needed |

The ten `area:` values, and where the boundary between neighbours falls:

| Label | Covers |
|---|---|
| `area:engine` | HY-MT model, install, manifest, engine runtime and process lifecycle |
| `area:ocr` | OCR engines (PP-OCRv6 and Windows OCR), language capability, preprocessing, recognition |
| `area:translation` | prompt, model request, response parsing, validation, output quality |
| `area:pipeline` | capture-to-overlay orchestration: retry, dedupe, queue, session state |
| `area:lifecycle` | startup, shutdown, window, tray, sleep, resume, persistence |
| `area:ui` | main, setup, selector, and overlay frontend behavior |
| `area:architecture` | module boundaries and structural ownership |
| `area:repository` | CI, tooling, testing, contributor workflow, maintainability |
| `area:governance` | GitHub metadata, review, ownership, history, ADR policy |
| `area:release` | packaging, upgrade, the manual release gate, release evidence |

Capture *timing and sequencing* is `area:pipeline`; the capture surface a user
drags is `area:ui`. Whether the engine starts is `area:engine`; whether its
answer is usable is `area:translation`.

Labels deliberately do not encode wave or status: milestones own sequencing and
checklists own completion. A new label means the taxonomy is missing a
dimension - not that one issue is unusual.

## Changes and pull requests

[`docs/CHANGE_CONTRACT.md`](docs/CHANGE_CONTRACT.md) is the single contract for
commit messages, product version ownership, pull request titles and
descriptions, merge history, and how ownership and review work. CI enforces its
mechanical parts in the **Change Contract** check.

`main` takes changes only through a pull request, with `Lint & Format`, `Tests`,
`Frontend & Browser`, and `Change Contract` green and every review conversation
resolved. Every pull request, including forks and Dependabot, takes those
GitHub-hosted checks. Privileged packaging and real Snapdragon/Adreno hardware
validation remain trusted-admin-only and are not pull-request jobs. Required
approvals are zero while this repository is effectively solo-maintained; the
contract says when that changes and who may bypass a rule to recover.

Merging always produces a merge commit - squash and rebase are disabled - and
the merged branch is deleted automatically. Your local branch and worktree are
untouched; `git fetch --prune` clears the stale remote pointers.

Update affected documentation in the same pull request, and answer the
template's **Documentation** section. The
[Agent Guide](docs/AGENT_GUIDE.md#documentation-maintenance) maps each kind of
change to the documents it affects.

Read the change contract before your first pull request. These are the rules
it deliberately leaves to review rather than mechanizing:

- Keep one bounded concern per pull request.
- Do not mix a visible product change with broad behavior-preserving extraction.
- Do not claim a performance improvement without comparable before/after
  measurements.
- Do not push, merge, close issues, or change repository settings without the
  authority required by the current task.

Check a branch before opening a pull request:

```powershell
npm run commits:check
```

That run is local feedback. CI is the gate.

## Writing clarity

Human contributors and agents follow the project-wide
[STE-inspired clarity standard](docs/AGENT_GUIDE.md#ste-inspired-clarity-for-all-contributors) for new or changed README,
documentation, help, error and UI text, comments, and delivery notes.

## Delayed issue closure

Released bug fixes awaiting reporter confirmation may enter the maintainer-only
[delayed closure process](docs/DELAYED_CLOSURE.md) after all non-reporter validation gates pass.
Writes happen in a daily scheduled run on `main` (and in a manual run with `mode=write`), only while the `DELAYED_CLOSURE_WRITES` repository variable is `enabled`.
