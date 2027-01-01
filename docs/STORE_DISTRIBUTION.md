# Microsoft Store distribution

For the opt-in release sync, manual draft preparation, and account setup, see
[Store release submission setup](STORE_SUBMISSION_SETUP.md).

The Store channel uses MSIX. It is separate from the GitHub MSI/NSIS channel;
Store packages do not contribute to `latest.json` or use the Tauri updater key.
Store publication still requires a reserved application identity and certification.
Post-publication [editorial corrections](RELEASE_NOTES.md#editorial-corrections-after-publication)
to GitHub notes do not update a Store submission.

Maintain Store descriptions and localized screenshots through the
[listing sources and publication instructions](store-listing/README.md).

## Partner Center privacy disclosure for usage statistics

Usage uploads are disabled by default. Keep them disabled in Store builds until
the following checklist is complete. Updating the listing files alone does
not update Partner Center.

- [ ] Test the [usage receiver](../services/feedback/README.md#usage-statistics-unreleased)
  with synthetic summaries only in an isolated environment. Verify production
  configuration without submitting a sample. Check the
  [request fields](../services/feedback/USAGE_SCHEMA.md) against the app data disclosure.
- [ ] Publish matching English and Simplified Chinese privacy copy on the
  product site and in the Store listing. Verify the privacy link in Partner Center.
- [ ] Update the Partner Center privacy disclosure for optional app usage and
  performance and fixed session error counts, purpose, enrollment notice/choice and withdrawal, seven-day local records, memory-only counts while logging is Off,
  eight-day summary deduplication, the existing 13-month policy for older summaries, and the proposed identifier-free schema 4 reporting, UTC first-report/error markers, estimated installation totals, long-term aggregate retention, and legacy schema 3 counting-key expiry. Document that the
  receiver discards the payload and stores no IP address in its statistics database. Verify the disclosure
  is live and record the confirmation with the release evidence.
- [ ] Use isolated fixtures and a mock transport to check clean and upgraded profiles. Verify that ignoring or dismissing the legacy-off invitation leaves sharing off, a rendered default-on notice never overrides an existing off choice, the disclosed categories match the actual
  request, and turning sharing off cancels pending sends.

### Default-on candidate gate (unreleased)

Before enabling the proposed default-on scope, review the actual schema 4
ingestion data flow independently of the aggregate dashboard and compact UI.
Verify what the payload contains, whether reports can be linked using any retained information,
the production receiver and network/request logs (including IP handling),
retention, parties and access permissions. Establish that the proposed
audience-measurement basis and Microsoft Store policy permit notice-based
default-on in the intended distribution scope. Microsoft Store §10.5.2 requires
express in-product opt-in when customer personal information is disclosed to
an outside service or third party. A dismissal button is not consent. If the
basis or applicability remains uncertain, keep the current opt-in release
behavior and use a compact affirmative control; do not enable production
uploads for this candidate. Match the app, site and Store privacy disclosures
to the final behavior and record the reviewed exact release SHA.

Verify no pre-notice send, no re-enabling previously disabled profiles, no
queued flush after disable, the legacy unset/on distinction, and the reporting
installation denominators with isolated synthetic fixtures and mock transport.

Only after confirmation, compile the approved Store release with
`MEOWCAL_USAGE_ENABLED=1`, `MEOWCAL_STORE_USAGE_DISCLOSED=1`,
`MEOWCAL_USAGE_RELEASE_CHANNEL=store`, the exact stable
`MEOWCAL_USAGE_RELEASE_VERSION` and the configured HTTPS `MEOWCAL_FEEDBACK_URL`.
List the version on the receiver only once it is public. Usage remains subject
to the exact reviewed enrollment and disclosure gate. For internal QA set `MEOWCAL_USAGE_DISABLED=1` before launching
even an official binary. Never send test summaries to production.

## Build

Use the repository's Windows Rust/Node prerequisites and Windows SDK MakeAppx and
MakePRI.
The capture and overlay windows need no .NET installation.

```powershell
./scripts/build-store.ps1 -Architecture arm64 `
  -PackageName '<Package/Identity/Name>' `
  -Publisher '<Package/Identity/Publisher>' `
  -PublisherDisplayName '<PublisherDisplayName>' `
  -PackageVersion '<major.minor.build.0>'
```

Copy identity values exactly from Partner Center. The package version is an
explicit, monotonically increasing Store submission number: its major must be
nonzero, all components must fit 16 bits, and its fourth component must be zero.
It is separate from the product version in `tauri.conf.json`; do not bump the
product version to build a Store package. Use the same package version and
identity for both architectures of a submission.

Keep the application version aligned across distribution channels when they
ship the same release. The Store package number is an independently increasing
delivery number, not a declaration that the product reached version 1.0. A
pre-1.0 application cannot copy its version directly into the Store identity,
because the Store requires a nonzero first component. Record product version,
package version, source commit and artifact hashes together for each submission.
Store certification may delay availability relative to the GitHub release.

Draft release and release preflight automatically prepare both native
architectures using the same `store_package_*`/`store_publisher*` dispatch
inputs. Enter the real Partner Center identity and an explicit Store version;
do not derive the version from the pre-1.0 application version. The draft
attaches both unsigned MSIX files and their hashes in `SHA256SUMS.txt`. For v0.12.0
and later, release sync also checks both portable ZIP names and checksum entries
against the GitHub asset metadata. Only the MSIX packages are submitted to the Store.
The standalone `store-package.yml` workflow remains available for independent
Store deliveries; its artifact checksum files are architecture-specific.

The script fetches and verifies the reviewed Core release, runs Store-feature
library tests and the real Core handshake, builds through the pinned Tauri CLI,
checks both PE architectures, and invokes SDK MakeAppx validation. It emits an
unsigned `.msix`, `SHA256.json`, and a loose `layout` directory. Each run uses a
new output directory to prevent stale files entering a package. `-CargoTargetDir`
selects a reusable build cache; `-OutputDirectory` must name a nonexistent path.

`.github/workflows/store-package.yml` provides the same build on native x64 or
ARM64 hosted runners, with explicit identity/version inputs and trusted-actor
checks. It uploads artifacts only. It has no Store credentials and does not
submit, publish, or modify a GitHub release. Run both architectures before a
submission; neither result proves the other architecture.

The Store signs MSIX packages during publication. Downloaded runtime executables
and GitHub installers still need their own trust assessment. A valid package
signature does not guarantee that Defender will accept every runtime sample.

### Packaged translation engine (unreleased)

Smart App Control blocks unsigned programs in Core's storage (#739) and accepts
the same files under the Store package's catalog. The package build therefore
places the pinned llama.cpp runtime in `resources/core/runtime/<runtime id>`.
It takes the files listed in `core/config/packaged-runtimes.v1.json` from the
pinned archive, checks each size, SHA-256 hash and PE architecture, and asks the
packaged Core to confirm them. The files add about 32 MB to the x64 package and
11 MB to ARM64.

This starts with the first pinned Core that reports `packagedRuntime` in
`--version-json`. Core 0.3.9 does not, and its package carries no engine files.

`libomp140.<architecture>.dll` in this list is LLVM's OpenMP runtime under the name
that the engine imports, as in Core's embedded archive. LLVM does not sign it, so
test the engine from a signed package with Smart App Control on before a
submission.

The optional Snapdragon runtime is still downloaded to Core's storage. Where
Windows blocks it, Core uses the packaged engine.

## Updates and data

The `store` Cargo feature removes the updater and restart plugins. The Store
Tauri configuration excludes their capabilities and updater endpoints.
The unreleased Settings flow checks Microsoft Store for updates to the
installed MSIX package. It uses the same startup limit and manual check as
the GitHub build. A Store result can open the product page; it cannot launch
the GitHub installer. GitHub releases do not determine Store availability.

Store builds use `com.meowcal.sub.store`; debug Store builds use
`com.meowcal.sub.store.dev`. Configuration, logs and WebView data are separate
from `com.meowcal.sub` and `com.meowcal.sub.dev`. They start with their own setup;
there is no automatic import of another channel's settings.

The Store's default Core base is `<package LocalCache>/<Store profile>/Core`, retaining Core's
`sub1/<profile>/<version>/<architecture>` partition structure. This keeps a
direct-install uninstaller from removing the Store's default engine files.
Windows `ApplicationData.LocalCacheFolder` supplies the physical path. A logical
AppData path can be redirected for the packaged parent while remaining invisible
to the downloaded inference process, which has no package identity. Resetting a
custom engine location restores that channel-specific default.
Users can still choose a custom storage directory; such files live outside
package-managed data and may remain after uninstall. Do not select another
installation's active engine directory when testing coexistence. Default data
retention on Store uninstall/reset must be checked with a signed installed
package before publication; loose registration does not establish it.

## Local validation

The MSIX declares `Microsoft.VCLibs.140.00.UWPDesktop` (minimum
`14.0.33728.0`) because the pinned Core requires the desktop C++ runtime.
Microsoft Store resolves this framework dependency. For sideloading or loose
registration, install the Microsoft-signed framework package matching the app's
architecture first, or supply it through `Add-AppxPackage -DependencyPath`.
A developer machine's existing Visual C++ runtime can hide a missing dependency;
verify activation on a clean Windows environment.
The app resolves the framework from its package dependency graph and prepends
that directory to Core's child-process `PATH`. Downloaded inference executables
have no package graph of their own; they inherit this search path without
changing the user's or system's environment.

Use `-Configuration Debug` and a clearly local package identity, for example
`MeowcalSub.StoreLocalTest`, `CN=Meowcal Sub Local Validation`, and package
version `1.0.0.0`. This is test identity/version data, not a Store reservation.
No certificate or trust-store change is required for loose registration when
Windows developer mode is already enabled:

```powershell
Add-AppxPackage -Register '<output>/layout/AppxManifest.xml'
```

Launch through the registered application entry (Start menu or package
activation), not by running the EXE directly. Verify real package identity,
the Store settings text, rejection of updater IPC, isolated data paths,
Core processes, capture/OCR/inference/overlay, and process cleanup. A debug
package must never be submitted. Do not bypass protection or add Defender
exclusions to make validation pass.

## Hosted lifecycle checks

`store-validation.yml` builds native x64 and ARM64 Release packages for every
pull request except documentation-only ones. Its
Windows 11 ARM job signs two test versions with a short-lived certificate,
installs the initial package, downloads the engine into an empty cache,
translates through the packaged application, upgrades with configuration
retention, translates after restart, and uninstalls the package and private
cache. After upgrading it captures an actual hosted desktop fixture through
Windows OCR and checks that the native overlay displays the resulting translation.
It also seeds a custom engine directory, checks translation after restart,
resets the app through Windows, and verifies that reset and uninstall retain the
external model while removing package-owned settings and cache. This tests a
persisted custom configuration, not a directory-picker UI.
Before native GUI checks, `prepare-store-desktop.ps1` applies Microsoft's
[DisablePrivacyExperience policy](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-privacy#disableprivacyexperience)
and dismisses an already-open privacy screen using the
[hosted ARM workaround](https://github.com/actions/runner-images/issues/14069).
Keyboard input requires a verified foreground CloudExperienceHost package;
Escape may also close its verified Start/Search panel. Preparation runs only on disposable
hosted runners, before build and immediately before lifecycle tests. The
capture fixture checks its rendered text and background pixels on the actual screen before
reporting readiness; the application must still capture, OCR, translate and
display the expected fixture text. Desktop preparation results and fixture
screenshots accompany lifecycle evidence.

The same runner installs the hash-pinned GitHub v0.8.6 ARM64 NSIS baseline,
opens it with a distinct saved language preference, and checks that Store
setup does not inherit that setting. After Store reset and removal, the direct
installation and configuration must remain unchanged and launch successfully;
the baseline is then uninstalled. This covers separate startup and data
isolation, not simultaneous translation by both channels.
Test signing and certificate trust are restricted to disposable hosted
runners; the workflow does not use production signing secrets.

Artifacts retain per-step results, package hashes, runtime module paths and
Defender status for 14 days. A failed job also keeps the MSIX packages it tested
for 7 days. A passing job keeps no package. To get one from a branch, dispatch
`store-package.yml`. For a hands-on check of a pull request, use the portable ZIP
that `portable-validation.yml` keeps for 7 days.

A new push to a pull request cancels its earlier Store and portable runs. Both
Store jobs restore the debug build outputs that the matching test job in
`test.yml` saved on `main`. They write no cache entry, and they compile the
release package from source on every run.

Hosted desktop checks do not replace real-device capture/OCR
or Store certification; a disabled protection status does not count
as protection-enabled acceptance.

The x64 job also attempts WACK when the runner has `appcert.exe` and an active
user session. Its artifact records tool availability, OS, exit status and the
unmodified report. Missing tooling is reported as not run; an unsuccessful
invocation fails the job. Inspect the report for failed and skipped tests even
when the process exits successfully. Required failures and partial reports fail
the job; optional findings remain visible as warnings and in the result artifact.
Windows Server diagnostics do not establish Windows 11 client functionality.
Microsoft now documents WACK as deprecated and optional for local
pre-submission checks. Official certification occurs through Partner Center;
a separate local x64 WACK report is not a submission prerequisite. See
[MSIX package validation](https://learn.microsoft.com/en-us/windows/msix/package/packaging-uwp-apps#validate-your-app-package-locally).

WACK's optional blocked-executables check also concerns Windows S mode. Core
and inference use child processes, and the optional OCR language installer
invokes elevated PowerShell. Do not claim S mode support from a passing overall
WACK result; see Microsoft's [Desktop Bridge test definitions](https://learn.microsoft.com/en-us/windows/uwp/debug-test-perf/windows-desktop-bridge-app-tests).

## Model license release gate

The pinned HY-MT1.5 GGUF model is governed by the
[Tencent HY Community License](https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF/blob/265b2e615a7dc9b06c435dc878829ad99a512ba2/License.txt),
separately from this application's AGPL license. Its territory excludes the
European Union, United Kingdom and South Korea. Without separate authorization,
worldwide Store availability is not an acceptable release configuration.
Market filtering alone does not resolve every downstream-use restriction. Exclude
the 27 EU countries, UK and Korea, plus separately listed EU territories: Åland
Islands, French Guiana, Guadeloupe, Martinique, Mayotte, Réunion and Saint Martin.
Disable automatic availability in future markets. The Store draft currently
selects 204 of 240 markets. The EU's [outermost regions](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=legissum%3Aoutermost_regions)
are part of the EU; not every overseas territory of an EU country is.

The app includes the unmodified license and Notice in `licenses/tencent-hy/`.
Setup displays the provider's GitHub handle and a brief non-affiliation notice.
An expandable "Model license and usage terms" section contains the provider's
full legal name, contact email, territory restrictions,
full license and Acceptable Use Policy, readable offline. Preparation
requires an unchecked-by-default model-terms acknowledgement; Settings retains
the same disclosure. These terms are separate from the application's AGPL license.
Review their sufficiency for downstream use before submission; the setup UI is
not geolocation enforcement or evidence of agreement by existing installations.
Section 3(e) requires prominent disclosure of the provider's full legal name.
Using a handle with the legal name in collapsed details requires review before
this presentation is used in a Store submission.
A model
download outside the MSIX does not remove these obligations for a product
using the model. The current Core manifest still marks distribution review as
required and links to `LICENSE`, while the upstream file is `License.txt`.
Correcting that embedded metadata must follow the reviewed Core release and
application pin workflow. Do not treat successful package validation as license
clearance or apply the model's restrictions to the application's AGPL source.

## Store branding

The desktop icon and MSIX logos share the canonical
[`assets/logo.svg`](assets/logo.svg) artwork. `build-store.ps1` copies
`src-tauri/icons/StoreLogo.png` (50×50), `Square44x44Logo.png` (44×44) and
`Square150x150Logo.png` (150×150) into the package. It also generates the Store
shell's target-size icons from the same artwork, with unplated variants for
light and dark Windows themes, and indexes those variants in `resources.pri`.
Regeneration instructions live in [`src-tauri/icons/README.md`](../src-tauri/icons/README.md).

The opt-in Store release workflow stages
[`assets/store-listing-logo-300.png`](assets/store-listing-logo-300.png) as the
square 300×300 listing logo for product `9NNK2X23VLWT` in each existing
language, alongside both MSIX packages. When explicitly activated, it commits
that submission for certification and requests publication after approval.
Other listing images remain as they are. Before activation, inspect each
language's optional logos in Partner Center and replace any that still contain
the orange cat with images rendered from the canonical SVG at the required
sizes. The workflow does not generate those optional sizes. See
[Store release submission setup](STORE_SUBMISSION_SETUP.md) for activation and
pending-draft safeguards.

## Before submission

- Reserve the name and supply actual Partner Center identity values.
- Build release MSIX packages for both architectures. Review available WACK
  diagnostics as an optional preflight, separate from Store certification.
- Test signed package installation and upgrades with normal protection,
  including GitHub/Store coexistence, uninstall/reset, and custom storage.
- Check cold-machine WebView2 availability and a complete first-time model and
  runtime download. No model weights are bundled in the MSIX.
- With a packaged engine, install the Store-signed package on x64 and ARM64 PCs
  with Smart App Control on, then complete setup and translate.
- Validate capture, Windows OCR, local inference and overlay on real hardware.
  GPU and long-duration claims require their own evidence.
- Review HY-MT/runtime distribution terms, capture privacy disclosures, and
  the `runFullTrust` capability explanation for certification.

## References

- [Microsoft package requirements and signing](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements)
- [Desktop C++ runtime framework packages](https://learn.microsoft.com/en-us/troubleshoot/developer/visualstudio/cpp/libraries/c-runtime-packages-desktop-bridge)
- [Desktop application packaging preparation](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-prepare)
- [Loose-file registration](https://learn.microsoft.com/en-us/windows/apps/develop/testing/loose-file-registration)
- [Store policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)
- [ADR-0006](adr/0006-store-distribution-channel.md)
