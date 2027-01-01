# Release packaging and the runner policy

Every GitHub Actions job in this repository runs on a GitHub-hosted runner.
There is no self-hosted runner, and nothing in Actions waits on a machine
somebody has to keep online.

`scripts/check-workflow-runners.mjs` enforces the policy below on every file in
`.github/workflows`, and runs as part of `scripts/verify.ps1 -Stage Frontend`.

## The runners a job may name

| Runner | What runs there |
| --- | --- |
| `ubuntu-24.04` | Change Contract, the pull request scope classifier, the required-check wrappers |
| `ubuntu-latest` | Release administration, release preflight asset validation, the legacy updater bridge |
| `windows-11-arm` | The aarch64 and frontend jobs of the Stage 2 verify gate, and ARM64 packaging |
| `windows-2025` | The x64 jobs of the Stage 2 verify gate, and x64 packaging |

Anything else is a policy violation, including `windows-latest`, `windows-2022`,
macOS, and any indirect value such as a repository variable or a matrix key. An
indirect value can resolve to a runner nobody reviewed, so `runs-on` must name
its runner in the workflow text. The one exception is the packaging expression,
which selects between two named images from the architecture input and is
checked through the literals it can produce.

## Packaging is native per architecture

`.github/workflows/package.yml` packages `x64` or `arm64`. The optional
`arm64_build_jobs` input selects 1, 2 or 4 compiler processes on the hosted
ARM64 runner (default 4). `use_rust_cache` defaults to false. Enable it only
when the dependency footprint fits the repository's shared cache budget.
`store-package.yml` accepts the same build controls. Release and preflight
forward their explicit cache choice to all package variants.

| Architecture | Runner | Rust target |
| --- | --- | --- |
| `x64` | `windows-2025` | `x86_64-pc-windows-msvc` |
| `arm64` | `windows-11-arm` | `aarch64-pc-windows-msvc` |

Each architecture builds on its own hardware. No step depends on Windows x64
emulation or on an MSVC cross-linker, so a packaging failure is a failure of the
code rather than of the host it happened to land on.

The standalone [Meowcal Core](../core/README.md) uses the same native runner
mapping through `.github/workflows/core-package.yml`. Its Cargo version is
independent of the application version. A Core release does not change the
application package, application tag, updater manifest, or product version.

An architecture the workflow does not recognize falls through to the x64 image
and is then refused by the "Resolve package contract" step, before any toolchain
work. That step also refuses to continue when the runner's own architecture does
not match the requested one, so a wrong-image build can never reach
`upload-artifact`.

The application package job declares its own toolchain rather than inheriting
one from the image:
Node from `actions/setup-node` and the Rust toolchain plus its target from
`rustup`.
`.github/actions/windows-package-build` owns Rust setup, hosted parallelism,
and the dependency cache for both direct and Store packages. x64 uses the
runner's processor count. Local ARM64 packaging still defaults to one compiler
process and respects an explicit `CARGO_BUILD_JOBS`, including x64 cross-builds.
Both local scripts restore the caller's build environment after success or
failure. ARM64 release profile safeguards remain target-specific.

When enabled, the pinned `Swatinem/rust-cache` action caches dependencies in
`package-output` or `store-target`. Direct and Store builds use separate keys
for each native target; they do not share the merge gate or Core package cache. Only `main`
saves entries. Branch preflights can restore matching `main` entries. Workspace
crates are rebuilt, and cached installer directories are removed before every
build. Default packaging leaves the merge gate's cache budget available.
Tests, the pinned Core handshake, signing and release asset validation
still run on cache hits. Both Tauri build commands pass `--locked` to Cargo.

## What a release run produces

NSIS installers and uninstallers offer English and Simplified Chinese and use
the application icon. MSI remains an `en-US` package: adding a second MSI
language would produce another artifact per architecture and requires a change
to the release asset contract below. Installer language does not set the app's
interface or subtitle languages.

With **Delete the application data** selected, the NSIS uninstaller retries
removal of remaining roaming and local app data and the default Sub 1 model
directory up to four times per folder, with a 250 ms pause before each retry.
Custom model locations and Sub 2's model directory are not removed.
In-place updates and uninstalls with the checkbox clear keep app data. An in-place
NSIS upgrade from the old WinUI bundle removes only its known helper files
under the install directory's `resources/`; Core, its runtime libraries and
user settings are kept. New portable ZIPs stage only the shipped Core payload,
even from a checkout containing old WinUI outputs.
Before the installer copies its first file it closes the app and waits until
Core's program can be replaced, closing Core if it does not end by itself. If
the file stays in use, the installer stops with exit code 2 and the installed
version stays as it was, unless the user chose to uninstall that version first
in the wizard. NSIS would otherwise skip the file in silent mode,
report success, and leave the old Core beside the new app.
After Tauri downloads NSIS, run `scripts/tests/nsis-data-cleanup.ps1` on
Windows to exercise both hooks with temporary files, including locked files,
install and update modes, and the data-removal checkbox.

Release and preflight also call `store-package.yml` for native x64 and ARM64
unsigned MSIX packages. Supply `store_package_name`, `store_publisher`,
`store_publisher_display_name` and `store_package_version` at dispatch. The
identity comes from Partner Center; the Store version remains an explicit,
independently increasing delivery number. Release validates it before reserving
the application tag. No application version is inferred or changed.

`.github/workflows/release.yml` reserves the tag, calls `package.yml` once per
architecture, then merges the artifacts and validates them. Each architecture
must contribute exactly one MSI, one NSIS setup executable, and one updater
signature, one official portable ZIP, plus one Release MSIX with the requested Store version.
The portable ZIP has its own update channel and includes the executable and pinned Core.
Direct installers and portable ZIPs include the architecture-matched app-local Visual C++ runtime
from the [Visual Studio redistributable directory](https://learn.microsoft.com/cpp/windows/redistributing-visual-cpp-files).
Core and its downloaded subprocesses use this packaged runtime without a
separate installer. Store builds retain their Windows framework dependency.
Packaging extracts and starts the assembled ZIP before uploading it. Its SHA256 is listed
with the Windows artifacts; the ZIP is never listed as a signed installer in `latest.json`.
`scripts/verify-release-assets.ps1` enforces that and writes
`SHA256SUMS.txt`; `scripts/build-updater-manifest.mjs` writes `latest.json`,
which is where the updater reads the per-architecture installer URL and its
minisign signature. The draft release attaches both unsigned MSIX packages. From v0.12.0,
`SHA256SUMS.txt` covers the four direct installers, both portable ZIPs and both MSIX packages.
Store packages never enter `latest.json`. The Store edition checks availability
through Windows rather than reading this manifest. The opt-in release sync workflow
submits them for Store certification after GitHub publication and requests
immediate publication if certified; it does not bypass certification. The artifact-only Store workflow
can still be dispatched independently. See [Store distribution](STORE_DISTRIBUTION.md).

Release notes follow [the release notes standard](RELEASE_NOTES.md).
The manifest notes string contains the user-facing Highlights and Fixes
sections. The complete notes remain the GitHub release body. Both initially
come from the tagged Markdown file.
Reviewed [editorial corrections](RELEASE_NOTES.md#editorial-corrections-after-publication)
can update the GitHub body without changing the tag or published assets.

The `.sig` files are not published. The updater reads the signature text out of
`latest.json` and never fetches a separate file.

## Optional usage statistics

Manual and preflight packaging leave reporting off. The official
`release.yml` run on `main` refuses to reserve a release tag without usage
approval and Store disclosure for the exact release. Before an authorized
release, set the repository variables `MEOWCAL_USAGE_APPROVED_VERSION` to the
stable application version without a leading v and `MEOWCAL_USAGE_APPROVED_SHA`
to the full reviewed commit. The Store build separately requires
`MEOWCAL_STORE_USAGE_DISCLOSED_VERSION` to match that version after Partner
Center disclosure. Configure the HTTPS receiver origin as `MEOWCAL_FEEDBACK_URL`.
The official release passes its validated version to every package job; each
job fails before building if its resolved reporting flag is off or its Store
disclosure is absent. Manual builds and release preflight receive no approval.
Clear the approvals after packaging. Client consent is still required where
applicable; this gate does not establish default-on eligibility.

Keep the receiver closed to that version until publication. Follow the
[receiver instructions](../services/feedback/README.md) for the public version
list. Before authorizing a build with default-on audience measurement, document the applicable exemption for the intended distribution scope, update app/site and Store disclosures, and verify that the notice has rendered before new collection and prior off choices remain off. Do not approve a build where the exemption is unavailable. Never submit test data there. For QA, including tests of a released
installer, launch a fresh process with `MEOWCAL_USAGE_DISABLED=1` and an
isolated profile. An ordinary launch of an official installer cannot tell
whether its operator is testing. Do not reuse a running production process.

## Standalone Core releases

Core version `X.Y.Z` is published under tag `core-vX.Y.Z` with four assets:

- `meowcal-core-vX.Y.Z-windows-x64.zip` and its `.zip.sha256` file
- `meowcal-core-vX.Y.Z-windows-arm64.zip` and its `.zip.sha256` file

Each ZIP contains only `meowcal-core.exe`, `meowcal-core.json`, and `LICENSE`.
The metadata binds the Core version, API version, architecture, executable hash,
and license hash. Packaging checks the PE machine type and runs the native
binary's `--version-json` contract after the Core test suite passes.

Core packaging uses all hosted runner CPUs and tests every Cargo target with
`cargo test --release --locked` before building the distributable in the same
release profile and target directory. The ordinary merge gate retains its debug
profile tests; packaging does not skip tests on a cache hit. Local ARM64 build
safeguards are unchanged.

The pinned `Swatinem/rust-cache` action restores Core dependency artifacts from
`core-package-target`, keyed by native target and toolchain/manifest inputs.
Preflight and release share this cache, separate from application and merge-gate
caches. Only `main` saves entries; branch preflights can restore `main` entries
but do not write their own. Cached dependencies are not release assets: every
run still builds Core, checks the native executable contract and PE machine,
and verifies the packaged hashes. Preflight and publication remain separate
runs and do not promote or reuse each other's ZIP files.

Use the Core preflight before publishing:

```powershell
gh workflow run core-release-preflight.yml --ref main
```

After it succeeds on both native runners, publish the matching Cargo version:

```powershell
gh workflow run core-release.yml --ref main -f version=X.Y.Z
```

`core-release.yml` accepts only `main`, reserves the immutable Core tag, and
creates the GitHub release with `--latest=false`. Only the trusted release
actors listed below can run these jobs. The application release remains the
repository's latest release and its `latest.json` updater contract is untouched.

Both applications pin the released ZIP digest, not the tag alone. Their product
builds fetch that artifact and never rebuild Core from the current source tree.
With a release lock present, the Rust build script fetches and verifies its
architecture's archive before compiling, including direct Tauri/Cargo builds.
The verified executable and license digests are compiled into the consumer;
replacing the resource and its adjacent metadata cannot redefine that pin.
The fetch step verifies the ZIP digest before reading the archive, then verifies
metadata, license, executable digest, PE architecture, and the native handshake.
Product verification compiles the lock's version into the consumer and runs its
handshake against that downloaded executable. Development and explicit
source-candidate verification (`scripts/verify.ps1 -CoreSourceCandidate`) build
an optimized candidate from `core/` and compile the source version instead.
Product release builds require the reviewed release lock and its verified asset.

Bootstrap a new Core version in this order:

1. Merge and run `core-release-preflight.yml`, then publish the Core release.
2. Download both published `.zip.sha256` files.
3. Run `scripts/write-meowcal-core-lock.ps1` in this repository and in the Sub 2
   checkout, using those two checksum files.
4. Review and commit the identical version, API, asset names, and digests in
   both `config/meowcal-core.lock.json` files.
5. Run the application preflight workflows. They now consume the immutable Core
   assets selected by those locks.

Before step 4, product packaging fails closed because there is no reviewed lock.
This ordering is required only when a Core version changes; ordinary application
releases keep consuming their existing pin.

## Fresh x64 setup

Dispatch **Fresh x64 setup through ModelScope** on `main` with a successful
0.16.0 preflight run ID and its full commit SHA. Confirm authorization to
accept the HY-MT license for this test before enabling the model terms box.
One disposable x64 runner verifies and installs the direct NSIS candidate.
Use `pwsh -NoProfile -File scripts/tests/fresh-install.Tests.ps1` for
local checks with synthetic data.

First launch creates the settings and backup and stops at Welcome.
Before any download, the runner redirects both files through symlinks,
restarts into first Setup and checks that a preference change reaches
both targets. Only claim a cross-drive result if `crossDrive` is true.

The test app and its Core child receive a loopback HTTPS proxy setting.
The listener closes the primary host's connection request. ModelScope and
its download hosts bypass the listener. The test requires a rejected
Hugging Face request, Core's fallback event, bytes in the partial file keyed
to the pinned ModelScope URL, and matching sizes and hashes for the final
model and runtime archive. This simulates a failed connection to the primary
source. It cannot establish availability from a particular region.

Check `fresh-install-result.json` for a visible sample with a distinct
translation, arrival at Home, and a separate English sentence translated to
Chinese by the local engine. These checks exercise text translation only.
Screen capture, OCR and overlay have their own gates. Statistics must stay
off. After Setup and a further restart, both links must remain intact.
Both targets must contain the saved preference and newly installed engine
and have identical file hashes.

Require `passed` and `cleanup` and a successful workflow. The runner
uninstalls the app and discards the test files. The uploaded summary omits
paths, URLs, text samples, app logs and configuration contents.

## Installed upgrade validation

Use **Installed upgrade validation** on `main` to check v0.15.0 → 0.16.0
on native x64 and ARM64. Each channel and architecture gets a fresh Windows
runner. Provide the numeric run ID and full commit SHA of a successful
`release-preflight.yml` dispatch on `main`. Select the model terms box only
with authorization to accept the [HY-MT license](../licenses/tencent-hy/License.txt)
on all four machines. The workflow has read-only repository access.

The check pins both published v0.15.0 installer formats by SHA-256 and verifies
the preflight archive digest before extracting one installer. It runs NSIS in
place. For MSIX it checks the original package identity and increasing Store
version before replacing the name and publisher with a disposable test identity.
It signs both packages with one temporary certificate. This exercises Windows
package replacement, separate from Microsoft Store certification and delivery.

The old app completes Setup, restarts and translates with Japanese → English
and CPU only. The candidate must reach Home without Setup, retain the same
settings and profile, translate again, and report usage statistics unavailable
and off. Check the registered paths before starting translation. Home can
already show an installed engine while the files are still in the old Core
folder. The probe uses the same readiness call as Start, then verifies the
files after the sample translation. The report keeps each completed check
if a later one fails. Official builds have separate consent tests. A disabled QA build
cannot establish how an authorized production endpoint behaves.

Inspect all four `upgrade493-result.json` reports. Require `passed` and `cleanup`
on each. The model and runtime ZIP must retain both the manifest hash and NTFS
file identity across the Core version change. Windows network events from the
upgrade through application shutdown must show local Core and inference server
traffic, with no external traffic from either process or the app. The runner
discards traces, private diagnostics and installers. It uploads only the
summary for 14 days. Record the preflight SHA, run links and outcomes before
the artifacts expire.

Run `pwsh -NoProfile -File scripts/tests/installed-upgrade.Tests.ps1` locally
to check rejection cases with synthetic data. The installer tests run only
after an authorized dispatch.

## Proving a change to the pipeline without spending a version

`.github/workflows/release-preflight.yml` runs both package jobs, merges the
artifacts, and runs the same asset verification, checksum, and manifest code the
release runs — then stops. It reserves no tag, creates no release, and holds
`contents: read` only.

`.github/workflows/core-release-preflight.yml` applies the same rule to Core: it
packages both architectures and runs `scripts/verify-core-release-assets.ps1`,
but creates neither a tag nor a GitHub release.

Both workflows call the same two scripts rather than each carrying a copy of the
logic, because a preflight that validated assets differently from the release
would pass while the release failed.

### Comparing package build times

Use `release-preflight.yml` on one immutable commit. Supply the same Store
identity and version for every run. Run with `use_rust_cache=false` and
`arm64_build_jobs=1`, then repeat with 4. If 4 fails, run with 2. Complete each
run before dispatching the next: another preflight on the same ref cancels the
previous run. Repeat each successful setting to check runner variance.

Retain the run IDs, commit, runner image, `rustc -Vv`, cache result, and package
job durations (`completed_at - started_at`, excluding queue time). Compare
direct and Store packages separately, with x64 as a control. A successful
comparison also requires the final asset, checksum and updater-manifest checks.
Inspect failed build logs for `STATUS_STACK_BUFFER_OVERRUN` (`0xc0000409`) and
memory failures; do not hide a failure with an automatic retry.

Each build writes `package-build.json` under its Cargo output directory. The
report records effective parallelism, host, commit, total script time and named
stage times, including the failing stage. Package workflows upload these reports
after success or failure. They are separate from release assets. Rust toolchain
setup and cache restore time remain in the job timings. Compare cold runs with
cold runs; compare warm runs only after a successful `main` run has populated
the relevant cache. Report cache sizes to check the repository's shared budget.

These controls prepare a release-profile experiment. Debug CI results and Linux
script tests do not establish Windows packaging speed or compiler stability.

## Who may run a privileged job

Host trust is the logins `PeterShanxin` and `ianmeowmeow`, not write access in
general. Every job that can reach `TAURI_SIGNING_PRIVATE_KEY`,
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, or `RELEASE_MIRROR_TOKEN` carries a
job-level `if:` on those two actors and excludes `dependabot[bot]`. GitHub
evaluates that `if:` before dispatch. A fail-closed step repeats the allowlist
as the job's first action, so a workflow edit that loosens the `if:` still stops
before checkout.

Packaging and release workflows have no `pull_request` trigger. Contributor and
fork code therefore never runs in a job holding a signing key; a reusable
workflow inherits no secrets unless its caller passes `secrets: inherit`, and
`package.yml` fails immediately with a named error when the key arrives empty.

The Stage 2 gate in `test.yml` runs fork and Dependabot code and must never
interpolate any of those secrets.

## Real-device validation is not a CI job

A GitHub-hosted ARM64 runner is a virtual machine. It cannot capture a screen,
place an overlay, exercise Windows OCR installation, or run the Adreno engine
path, so no Actions workflow can honestly claim to verify this application on a
Snapdragon device.

That evidence comes from the manual Windows gate described in
[`CONTRIBUTING.md`](../CONTRIBUTING.md) and
[`docs/CHANGE_CONTRACT.md`](CHANGE_CONTRACT.md): a human runs the change on real
hardware and records the commit, the architecture and Windows build, the
scenario, and the observed result.

The automated half of that local check is `scripts/verify.ps1`, which is what
the hosted gate runs. On an ARM64 machine it covers both shipped architectures,
because Windows x64 emulation runs one way only:

```powershell
./scripts/verify.ps1 -Stage All -Target aarch64-pc-windows-msvc
./scripts/verify.ps1 -Stage All -Target x86_64-pc-windows-msvc
```

Running it locally proves the same things CI proves. It does not replace the
manual gate, and the manual gate does not replace it.
