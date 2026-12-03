# Agent Guide

This is the canonical working contract for automated and human-assisted changes
to Meowcal Sub.

## Read order

1. live source, tests, and `.github/workflows/`;
2. this guide, `docs/CODING_STANDARDS.md`, `docs/ARCHITECTURE.md`, and
   `docs/MAINTAINABILITY_BASELINE.md`;
3. accepted ADRs under `docs/adr/`;
4. `CONTRIBUTING.md`;
5. historical plans only as non-normative context.

If guidance conflicts with live behavior, stop and record the contradiction.
Do not silently choose the more convenient interpretation.

## Product boundary

- Keep Tauri 2 and Rust. Core reads subtitles with PP-OCRv6 by default and
  with Windows OCR when the user selects it or the source is Korean
  ([ADR-0007](adr/0007-embedded-pp-ocr-recognizer.md)).
- Tencent HY-MT is the only supported normal-mode translation engine.
- Meowcal Core owns engine installation, verification, lifecycle, health,
  repair, rollback, sample inference, and native OCR. The app consumes a pinned
  Core process through its versioned API; it owns session and UI policy.
- Generic endpoints and arbitrary models may exist only in disabled-by-default,
  unsupported developer mode.
- Do not replace Sub 1 with the archived Python/OpenSubtitles proposal. The
  independent Meowcal Sub 2 product consumes Core through the same API; its
  subtitle search, matching, BGE, gap-fill, and timeline logic stay in Sub 2.
- The `feat/hymt-foundry` prototype branch no longer exists on the remote. Its
  retained material landed through the reviewed engine and translation lanes;
  the dated plans that discuss it are history, not work still to mine.

## Workspace safety

- Use an isolated worktree for every implementation lane.
- Inspect `git status`, branch, remote, and relevant diffs before editing.
- Preserve unrelated tracked and untracked changes.
- Stage only scoped files.
- Never use destructive reset or checkout commands to erase unknown changes.
- Identify exact PIDs before stopping repository processes.
- Prefer hosted Windows runners for package lifecycle tests. Batch local VM
  checks in one stable session; do not overlap Sandbox clients or repeatedly
  recreate guests. If a guest hangs, shutdown times out, or the host crashes,
  stop lifecycle retries and preserve evidence before reassessing. Do not
  change host power state, virtualization features, or drivers to unblock tests.

## Local build storage

- Check free space and resolved build-output sizes before a new worktree or large
  build, at handoff, and weekly during active development. Suggested review
  thresholds are 20 GiB per output tree or 50 GiB across this repo's worktrees.
  Below 100 GiB free, estimate the next build's needs and report capacity risk;
  proceed when the available capacity is sufficient. These are not deletion rules.
- Keep warm incremental outputs; do not `cargo clean` after routine verification.
  Development launchers default to `%LOCALAPPDATA%/meowcal-sub/cargo-build`,
  verification to `src-tauri/target`, Core to `core/target`, and packaging to
  `-CargoTargetDir` or a temporary architecture-specific directory. Record actual
  overrides and reuse compatible outputs through existing options, coordinating
  concurrent writers and keeping incompatible toolchains/build policies separate.
- Before retiring a worktree or output, check tracked, untracked and ignored
  files, branch/upstream state, active tasks and process ownership. Clean Git,
  pushed commits, merged branches or age do not make local files disposable.
  Original media, evidence, private inputs, exports and signed packages need
  retention decisions; only outputs with known inputs/rebuild commands are
  rebuildable candidates. Preserve needed local files separately and read them
  back (compare binary hashes); Git snapshots do not cover ignored files.
- Follow existing user authority without asking again for covered actions; request
  authority only where missing. These guidelines grant no new deletion authority.
  Stop maintenance on uncertain ownership or failed preservation checks. After
  authorised maintenance, verify retained work and use the normal build gate;
  report recovery failures without broadening cleanup or data access.

## Delivery

- Use small, reviewable changes with a coherent checkpoint commit.
- `docs/CHANGE_CONTRACT.md` owns commit subjects, product version ownership, and
  pull request titles and descriptions. Run `npm run commits:check` before
  opening a pull request; the **Change Contract** CI check is the gate.
- Keep visible behavior separate from structural refactors.
- Give shared config, event, and state-machine contracts one owner.
- Keep Tauri commands and DOM event handlers thin.
- Do not extend known monoliths when a reviewed boundary exists.
- Update affected documentation in the same change; see
  [Documentation maintenance](#documentation-maintenance).

External writes require explicit authority. This includes pushes, pull requests,
issue changes, comments, releases, merges, branch deletion, and repository
settings. Never infer merge permission from permission to open a PR.

`main` accepts changes only through a pull request with its required checks green
and every review conversation resolved. Required approvals are zero while this
repository is solo-maintained - a documented condition, not an oversight; the
change contract states what activates one approval. The admin bypass exists for
recovery. If you use it, say so in the pull request or commit message.

Merging always produces a merge commit, and the merged branch is deleted on the
remote automatically. Do not treat a remote branch as durable storage for
evidence: cite the merge commit, the pull request, or a file on `main`. Your
local branch and worktree survive; remove a finished worktree deliberately with
`git worktree remove`.

## Quality bar

Treat every artifact as maintainer-owned, not as a trace of an AI session. Apply
this quality bar to code, comments, documentation, PR and issue text, UI copy,
architecture, configuration, and handoff notes.

- Do not narrate the prompt, agent, implementation journey, discarded approaches,
  or direction changes unless future maintainers need that rationale.
- Do not add boilerplate prose, obvious comments, duplicate summaries or rules,
  ceremonial files or checklists, or placeholder documentation merely to make a
  change look complete.
- Do not introduce wrappers, abstractions, fallbacks, compatibility paths, feature
  flags, or configuration "just in case". Each extra mechanism must satisfy a
  current requirement or documented risk.
- Prefer direct code and concise human-quality prose. Comments should explain
  non-obvious reasons, invariants, or trade-offs rather than restating the code.
- Current docs, UI copy, PRs, and issues should state current behavior directly.
  Put history in issues, ADRs, changelogs, or dated plans unless it is required to
  apply a live safety, compatibility, or unsupported-behavior boundary.
- Before handoff, inspect the diff specifically for AI slop and remove words,
  files, layers, and indirection that add neither required behavior nor durable
  information.

## Documentation maintenance

Update every affected document in the same pull request as the change that
makes it inaccurate. A later documentation pull request is not a substitute.

| When a change affects | Update |
| --- | --- |
| User-visible behavior, settings, UI labels, or user workflows | [`docs/USAGE.md`](USAGE.md); [`README.md`](../README.md), [`README.zh-CN.md`](../README.zh-CN.md), and the [product site](../site/README.md) copy when their summary, quick start, limits, or privacy statement changes |
| Defaults, configuration, storage locations, interfaces, events, states, timeouts, cancellation, retries, or recovery | [`docs/ARCHITECTURE.md`](ARCHITECTURE.md); [`core/README.md`](../core/README.md) for the Core API or Core storage |
| Evaluation methods, datasets, metrics, budgets, or acceptance criteria | [`evals/README.md`](../evals/README.md), the affected benchmark README, [`docs/CORE_PERFORMANCE.md`](CORE_PERFORMANCE.md), or [`docs/evidence/README.md`](evidence/README.md) |
| Release, update, Store, migration, or rollback procedures | the release and update contract in this guide, [`docs/RELEASE_PACKAGING.md`](RELEASE_PACKAGING.md), [`docs/STORE_DISTRIBUTION.md`](STORE_DISTRIBUTION.md), and the release notes under `docs/releases/` when a release ships |
| Contributor commands, gates, build profiles, or workflow | [`CONTRIBUTING.md`](../CONTRIBUTING.md) and this guide |

Every pull request answers the **Documentation** section of the template: it
names each updated document, or it states why no document is affected. Review
treats a missing or unexplained answer like a missing validation result.

- Keep `README.md` / `README.zh-CN.md` and `docs/USAGE.md` /
  `docs/USAGE.zh-CN.md` equivalent in meaning, with reciprocal language links.
  Update both languages in the same pull request, including installation,
  troubleshooting, and FAQ sections. Developer and legal documents do not
  require translations.
- Run `npm run docs:check` for section structure, link destinations, example
  commands, language entries, and README image availability. Review translation
  meaning and exact UI terms separately; structural parity cannot prove them.
- Add both language messages and matching named placeholders for every new UI
  string. Run `npm run i18n:check`. Keep UI language separate from subtitle
  language settings and preserve technical support codes.
- Use **Meowcal Sub** in English and **Meowcal Sub · 妙影** in Chinese.
  Use the canonical layered-card assets in `docs/assets/`; follow their
  [regeneration instructions](assets/README.md). Refresh affected screenshots
  from the real app after UI changes and identify unreleased previews.
- User documents describe the latest published release. When `main` contains
  behavior that no release has shipped, say so where the behavior is described,
  and do not present it as generally available.
- Use exact UI labels from the source. Do not invent defaults, paths, commands,
  or measurements; verify each one against source, tests, or a recorded run.

## Release and update contract

- Before drafting notes or preparing an app release, read
  [Release notes](RELEASE_NOTES.md#before-drafting). Compare the previous public
  app tag to the exact candidate, account for every meaningful user-facing
  change, and lead with the most noticeable improvement. Verify both languages
  and the in-app and Store previews before running `release.yml`.
- For wording corrections after publication, follow the
  [editorial correction process](RELEASE_NOTES.md#editorial-corrections-after-publication).
  Preserve the tag and published assets.

- Store builds use `scripts/build-store.ps1` and the `store` Cargo feature.
  Draft release and preflight prepare both Store architectures through
  `store-package.yml`, with explicit Partner Center identity and an independent
  Store version supplied at dispatch. MSIX assets and checksums accompany the
  draft; MSIX never enters `latest.json`. `store-release-sync.yml` remains
  inactive until its environment switch is enabled; after a trusted stable
  GitHub release is published it verifies assets, commits the Store submission
  with `Immediate` publication, and reports certification status daily.
  Existing drafts are protected and never deleted automatically. A trusted
  manual dispatch on `main` reads published Store package versions and any
  pending submission before release preparation.
  They exclude the Tauri updater, query native Store package availability only,
  and isolate default config/engine storage from direct installations. Follow
  [Store distribution](STORE_DISTRIBUTION.md); never publish debug/local
  identities or treat loose registration as signed install/upgrade evidence.

- The Tauri CLI is pinned in `package.json`. It is versioned independently of
  the `tauri` crate - the two numbers are different series and are not expected
  to match - but it must be recent enough to patch `__TAURI_BUNDLE_TYPE` into
  the binary. Never invoke it through `npx --yes @tauri-apps/cli@2`, which
  resolves to whatever is cached on the build machine; use the pinned one.
  That marker only chooses between `windows-x86_64-nsis` and `windows-x86_64`
  manifest keys: the Windows updater decides how to install from the bytes it
  downloaded, so a missing marker does not stop an update.
- Packaging signs the installers with `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` from repository secrets. The matching
  public key lives in `tauri.conf.json`. Rotating one without the other makes
  every installed copy reject every future update; there is no recovery path
  except a manual reinstall.
- `latest.json` is generated by `scripts/build-updater-manifest.mjs` from the
  built artifacts, never written by hand. It names `windows-x86_64` and
  `windows-aarch64` explicitly, and the release job fails when either
  architecture's installer or signature is missing.
  Its notes string keeps the user-facing Highlights and Fixes sections from
  the release file. Settings previews up to three changes, shows additional
  details when present, and links to the version-specific GitHub release.
- This public repository is the canonical release and updater location. New
  builds fetch `releases/latest/download/latest.json` here, and that manifest's
  installer URLs point to assets on the same canonical release.
- Clients released through v0.6.9 still fetch `latest.json` from
  `PeterShanxin/Meowcal-Sub-releases`. After a human promotes the canonical
  draft, manually run `publish-legacy-update-bridge.yml`. It verifies the
  canonical latest release and copies **only** `latest.json` to the matching
  legacy release. The manifest still points back to canonical installers; no
  duplicate binaries or showcase content is published. The workflow needs
  `RELEASE_MIRROR_TOKEN`, a fine-grained token with Contents: read and write on
  the legacy repository only.
- Applying an update runs the installer over the running installation and ends
  this process without `RunEvent::Exit`. Anything that must happen first belongs
  in `update_handoff`, not in an exit handler.

## Verification

Windows is the production/native validation target. Linux is a development/CI
target only; it ships no installers or supported native application. Run the
[Linux prerequisites and coverage contract](../CONTRIBUTING.md#linux-development-and-test-target),
then `bash scripts/verify-linux.sh` on a Linux agent VM. The default `all` run
is required for the Linux handoff; report Windows CI and any native/manual gap
separately. Do not describe Linux success as a full application or Windows pass.

For feedback changes, check the Linux workerd test and the Windows frontend
job's `feedback-native-windows-arm64` screenshot artifact. The screenshots cover
both entry points. The receiver's local test commands are in its
[operations guide](../services/feedback/README.md).

Run the authoritative Windows gate from the repository root:

```powershell
.\scripts\verify.ps1
```

For focused iteration only:

```powershell
.\scripts\verify.ps1 -Stage Lint
.\scripts\verify.ps1 -Stage Test
.\scripts\verify.ps1 -Stage Frontend
```

`-Target` names a Rust triple instead of the host's. CI uses it to cover both
shipped architectures from one machine, because the crate compiles different code
for each - see the `cfg(target_arch)` split in `engine_launch.rs`. Windows x64
emulation runs one way only, so `-Target aarch64-pc-windows-msvc` is refused on
an x64 host rather than silently building something it cannot execute.

```powershell
.\scripts\verify.ps1 -Stage Test -Target x86_64-pc-windows-msvc
```

The default `All` stage is required before a Windows handoff. It runs its own contract
tests, prepares validation resources, uses the tracked Cargo and npm lockfiles,
and includes the real browser-to-Rust bridge smoke.

Both frontend gates run `npm audit --audit-level=high` against the full lockfile.

The Test stage runs named cargo targets, not the whole suite: `--lib` and
`--test command_contracts`. Add new integration targets to both `verify.ps1` and
`scripts/tests/verify.Tests.ps1`, which asserts the exact invocation list. A failed
clean-checkout prerequisite is a repository defect, not a reason to skip verification.

`src-tauri` links Core by path, so a change to `core/Cargo.toml` must ship with
the matching `src-tauri/Cargo.lock`. Dependabot's `/core` pull requests update
only `core/Cargo.lock`; add the consumer lockfile to that branch with
`cargo update -p meowcal-core --manifest-path src-tauri/Cargo.toml`. The Lint
and Test stages check this first and print that command. The two lockfiles may
still resolve a shared crate to different compatible versions; that is expected.

On ARM64, set `CARGO_BUILD_JOBS=1` for any cargo invocation against a cold
target directory - a fresh worktree, a cleaned tree, a new machine. Parallel
rustc exhausts its compiler stack and fails with `STATUS_STACK_BUFFER_OVERRUN`
(`0xc0000409`) on several unrelated dependencies at once, which reads as a
dependency problem and is not one. rustc is a host-architecture process whatever
it targets, so a cross-build to x64 needs this too. `verify.ps1` now applies it
itself when the host is ARM64 _and_ the target directory is cold, and
`build-package.ps1` applies it on any ARM64 host. An explicit `CARGO_BUILD_JOBS`
from the caller always wins. Both application packaging scripts restore the
caller's Cargo environment after success or failure. A bare `cargo test` still
does neither.

That default is for a local ARM64 machine. The hosted `windows-11-arm` gate sets
`CARGO_BUILD_JOBS` to the runner's core count instead, because the failure does
not reproduce on that image - measured in
[`docs/plans/2026-09-10-ci-gate-timing.md`](plans/2026-09-10-ci-gate-timing.md).
It matters on a cache miss, which is when the gate compiles the dependency tree
and the cold-directory default would otherwise serialize it.

The browser smoke allocates a free frontend and backend port for each run, so it
coexists with whatever else is on a shared machine. Never free a port by stopping
another project's process; set `MEOWCAL_FRONTEND_PORT` and `MEOWCAL_HTTP_PORT` if
you need fixed addresses.

Hosted Store lifecycle preparation is restricted to disposable runners. Require
physical fixture visibility and real capture/OCR/translation/overlay results;
creating a fixture window is not evidence that another Windows screen has not
obscured it.

Browser mode does not prove Tauri-only capture, OCR, selector, overlay, tray,
window, installer, or runtime-process behavior.

## Development commands

```powershell
.\dev-browser.cmd                                # browser-only UI iteration
.\dev-tauri.cmd                                  # Tauri dev flow, ARM64 or x64 host
.\scripts\build-package.ps1 -Architecture auto   # architecture-matched MSI/NSIS
```

The supported development launchers use the isolated development namespace
(`com.meowcal.sub.dev`), keeping config, engine/cache, logs, and persisted
settings separate from the installed production profile (`com.meowcal.sub`).
Two inputs choose the data a checkout build touches: the Tauri identifier
(config, WebView data and the Core profile) and the Rust build profile (the
session log folder). [`CONTRIBUTING.md`](../CONTRIBUTING.md#build-modes-and-user-data)
lists the result for each command.

- Never run a release-profile build from a checkout with the production
  identifier against the installed application's data. `tauri build`,
  `build-package.ps1`, and executables they produce use `com.meowcal.sub`.
  On startup, Core can migrate that config's engine paths to the checkout's Core
  version.
- For an optimized local run, keep the development identifier and set
  `MEOWCAL_LOG_DIR`, because a release-profile build writes session logs to the
  production log folder.
- If a test genuinely needs the production namespace, close the installed app,
  back up `%APPDATA%\com.meowcal.sub\config*.json` from a process that sees
  the real `%APPDATA%` (agent sandboxes can virtualize it), and restore and
  hash-check the files afterwards.

`build-package.ps1` applies the verified ARM64 compiler safeguards. Browser mode
does not prove Windows OCR, capture, selector, overlay, tray, installer, or
DPI/window behavior.

## Continuous integration

- `.github/workflows/linux.yml` runs `scripts/verify-linux.sh` on
  `ubuntu-24.04` for PRs and pushes to `main`. It is additional development
  feedback; keep all Windows merge gates and native evidence requirements.
  The Linux browser tests serve real pages with no backend and assert the offline
  state. They never substitute for the Windows browser-to-Rust bridge smoke.

- The Stage 2 merge gate is `.github/workflows/test.yml`. Runtime, build, and
  workflow changes, and every push to `main`, run `scripts/verify.ps1` on
  GitHub-hosted Windows, including forks and Dependabot.
  Documentation-only pull requests skip that Windows suite; Ubuntu wrappers keep
  the required names `Lint & Format`, `Tests`, and `Frontend & Browser`. They
  use `permissions: contents: read` and `pull-requests: read` and must never
  interpolate `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`,
  or `RELEASE_MIRROR_TOKEN`. Do not drop the `pull_request` trigger: that would
  deadlock those required checks.
- The gate verifies each architecture on its own image, in parallel:
  `windows-11-arm` runs the aarch64 lint, the aarch64 tests, and the frontend
  and browser stage; `windows-2025` runs the x64 lint and the x64 tests. A
  required wrapper must name every Windows job of its stage in `needs` and in
  `HEAVY_RESULTS`, or it reports green for an architecture nothing verified.
- Every Windows gate job shares `.github/actions/windows-rust-gate`: Node, the
  Rust toolchain for that job's one target, `Swatinem/rust-cache`, and the
  build parallelism. It also uses `.github/actions/prepare-reviewed-core` to
  download the locked archive once through the GitHub CLI. Store validation
  shares that preparation. Consumers use `MEOWCAL_CORE_ARCHIVE` and retain the
  existing hash, package and executable checks. The cache includes both
  `src-tauri` and `core` targets.
  Only `main` writes cache entries, keeping branch builds from filling the
  repository cache budget. What keeps fork code out of the entry `main` restores is
  separate: GitHub scopes a written entry to the ref that wrote it. The
  third-party cache action is pinned to a commit, not a tag.
- Core packaging uses its own target-keyed dependency cache, shared by Core
  preflight and release; only `main` writes it. Its locked all-target tests run
  in the release profile to reuse dependencies when building the distributable.
  The ordinary merge gate still runs debug tests. Hosted packaging uses the
  runner's CPU count; local ARM64 compiler safeguards remain unchanged.
- Direct and Store packaging share `.github/actions/windows-package-build`.
  Hosted ARM64 packaging defaults to four Cargo jobs; preflight can select 1,
  2 or 4 and disable Rust caching for comparable cold runs. Keep local ARM64's
  one-job default and the existing target-specific release profile safeguards.
  Package dependency caching is opt-in to protect the shared cache budget.
  Separate entries by package channel and native target; only `main` writes
  them. Discard cached installers before building.
  Preserve `package-build.json` timing reports on failures and keep them out of
  release assets. Follow the comparison method in `docs/RELEASE_PACKAGING.md`;
  debug CI does not prove release-profile compiler stability.
- Every job runs on a GitHub-hosted runner. `ubuntu-24.04`, `ubuntu-latest`,
  `windows-11-arm`, and `windows-2025` are the only runners a workflow may name;
  `windows-latest`, `windows-2022`, macOS, and any indirect value such as a
  repository variable are refused. `docs/RELEASE_PACKAGING.md` is the contract
  and `npm run runners:check` enforces it.
- Windows packaging is native per architecture: `windows-2025` builds x64 and
  `windows-11-arm` builds ARM64, each with its own Rust target. No packaging
  step depends on x64 emulation or an MSVC cross-linker.
- Packaging, release, preflight, and the legacy-bridge job that holds
  `RELEASE_MIRROR_TOKEN` run only when `github.actor` is `PeterShanxin` or
  `ianmeowmeow`. That includes `workflow_dispatch` and `workflow_call`. Host
  trust is those two logins, not write access in general. Forks, Dependabot,
  and any other login must not schedule those jobs. Fork approval does not
  cover a future write login adding a new workflow.
- `release-preflight.yml` runs both package jobs and the same asset, checksum,
  and manifest code the release runs, then stops. Use it to prove a pipeline
  change instead of spending a version number.
- Release administration and the legacy bridge stay on `ubuntu-latest`: they
  need no Windows toolchain, and release-write permission belongs on the
  narrowest job that can do the work.
- The `Change Contract` job stays on `ubuntu-24.04`: it reads Git metadata
  and runs a dependency-free Node script, so putting it on Linux reports a
  misnamed commit in seconds without occupying the hosted Windows gate.
- Superseded pull request runs cancel; `main` runs do not, because a cancelled
  post-merge run leaves `main` unverified.
- `.github/workflows/pages.yml` builds the [product site](../site/README.md) for
  pull requests that touch it, checks desktop/mobile layouts without JavaScript,
  and publishes it to GitHub Pages from `main`. The build uploads browser
  screenshots. Only its deploy job holds `pages: write`. It is not a required check.

## Real-device validation is not a CI job

No workflow verifies this application on Snapdragon hardware, because a hosted
ARM64 runner is a virtual machine. That evidence comes from the manual gate
below; `docs/RELEASE_PACKAGING.md` explains the boundary and gives the local
`scripts/verify.ps1` invocations that cover both shipped architectures.

## Manual gate

After every visible behavior change, require fresh Windows evidence on the
tested commit. Do not reuse an earlier manual pass after changing behavior.
Report hardware architecture, Windows build, scenario, observed result, and
relevant logs or timing.

For subtitle-gate regressions, the existing reproduction page and the offline
[moving-scene fixture](../evals/band-gate/README.md) are accepted native inputs.
Authored cue timings and negative controls make these regressions reproducible
without external media dependencies; they do not establish general movie reliability.
Run the equal-width and negative/recovery scenarios at 1x through real Windows
capture, OCR, translation, and overlay; retain cue-level and negative-band
results. A browser-only fixture run does not satisfy this gate.

Honor any explicitly required real-media or long-duration acceptance test in
addition to the fixture. Never claim completion while such a test or another
required manual gate remains outstanding.

## Evidence and claims

- Diagnose from source, logs, tests, and measured behavior.
- Keep deterministic validation rejection separate from transient transport
  failure.
- Never label source OCR as successful translation.
- Never claim performance improvement without comparable before/after data.
- Never claim ARM64 evidence proves x64 behavior.
- Treat model/runtime download metadata as security-sensitive supply-chain data.

## Document classes

- `README.md` and `README.zh-CN.md`: current user/developer entry points with
  equivalent meaning.
- `docs/USAGE.md` and `docs/USAGE.zh-CN.md`: paired user guides, installation,
  troubleshooting, and FAQ for the latest release, with unreleased changes marked.
- `LICENSE`, `CLA.md`, `SECURITY.md`, and `TRADEMARKS.md`: community license
  (AGPL-3.0-only), contributor grant, vulnerability reporting, and branding.
- `CONTRIBUTING.md`, this guide, and `docs/CODING_STANDARDS.md`: normative.
- `docs/CHANGE_CONTRACT.md`: commit, version, and pull request contract.
- `docs/ARCHITECTURE.md`: current and target module ownership, runtime
  contracts, and storage isolation.
- `core/README.md`: Core API and storage contract.
- `evals/`, `docs/CORE_PERFORMANCE.md`, and `docs/evidence/`: validation
  methods, budgets, and privacy-safe recorded evidence.
- `docs/releases/`: per-release notes; `docs/STORE_DISTRIBUTION.md`: the Store
  channel.
- `site/README.md`: the product site for Sub 1 and Sub 2, its build, and what a
  release of either app must update.
- `docs/MAINTAINABILITY_BASELINE.md`: enforced ceilings and ratchet procedure.
- `docs/RELEASE_PACKAGING.md`: the hosted runner policy, native per-architecture
  packaging, the release and preflight asset contract, and who may run a
  privileged job.
- `docs/adr/`: accepted or proposed cross-cutting decisions.
  [`adr/README.md`](adr/README.md) owns when a decision needs an ADR at all, the
  four status values, and how one ADR supersedes another.
- `docs/plans/`: dated plans and evidence, not standing policy.
- `docs/archive/`: superseded historical context. Never convert a historical
  plan into an ADR; supersede it and leave it where it is.

`CLAUDE.md`, `AGENTS.md`, and `agent.md` are pointers to this guide. Keep them
as pointers; put the actual contract, including the quality bar, here so every
agent reads one source.

## Maintaining this guide

Treat this file as living working memory, not a frozen contract. Maintain it
actively whenever an update would help the next agent:

- When you learn a rule, invariant, or gotcha that would have saved you time,
  add it here in the same change that taught it to you.
- When live behavior contradicts a statement here, fix the statement or record
  the contradiction explicitly. Never leave a known-false line standing.
- When a command, path, gate, or ownership boundary changes, update it here
  before handoff.
- Prefer editing an existing line over appending a near-duplicate. Delete
  guidance that no longer applies rather than accumulating exceptions.
- Keep entries short, imperative, and verifiable. Move dated narrative and
  one-off evidence to `docs/plans/`; keep only standing policy here.

Guide edits are normative and reviewable: state what changed and why in the
change description. Do not weaken a safety, privacy, or evidence rule here to
make a task easier — raise the conflict instead.

## STE-inspired clarity for all contributors

This project-wide writing standard applies to human contributors and agents.
Apply it to all new or revised repository text, including documentation, README
files, help text, error messages, UI text, comments, and delivery notes;
it does not require a bulk rewrite of existing content.

These principles are inspired by Simplified Technical English. They do not
establish certified ASD-STE100 compliance.

- Use one consistent term for each concept. Preserve precise domain terms.
- Name the subject and action clearly. Use explicit nouns when a pronoun could
  refer to more than one thing.
- Put a condition before the action that depends on it.
- Use one instruction per sentence when that makes the sequence easier to follow.
- Keep sentences short and readable without losing necessary qualifications.
- Support claims of completion with verification evidence. Name the check,
  result, and relevant limitations; distinguish unverified work from a pass.

Apply these principles in the language appropriate to the project and reader.
Do not force English or English word-count limits onto Chinese or other languages.
Preserve domain precision, necessary warnings, and the product's voice.
Review meaning in context. This writing standard does not require mechanical CI prose lint or new dependencies.

### Example

Before: "Restart it after it finishes, then check that it worked."

After: "When the download finishes, restart the app. Confirm that Settings shows
the downloaded version. Report the version you observed."

中文：将“完成后重启它，确认正常”改为“下载完成后，重启应用。在设置中确认版本号与下载的版本一致。记录实际看到的版本号。”

### Review checklist

- Are terms consistent and domain meaning intact?
- Can the reader identify the actor, action, object, and applicable condition?
- Are instructions and references unambiguous and easy to follow?
- Does the language suit the reader and preserve the product's voice?
- Do completion claims include actual evidence and remaining limits?
