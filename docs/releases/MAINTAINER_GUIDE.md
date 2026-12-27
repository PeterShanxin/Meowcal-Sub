# Maintainer release guide

Read this only for authorized release work or changes to the privileged
release workflow. This guide does not grant publication permissions.

## Read before preparing a release

- [Release notes](../RELEASE_NOTES.md): compare the previous public app tag
  with the exact candidate; put the most noticeable user-facing changes first.
- [Release packaging and preflight](../RELEASE_PACKAGING.md): versioning,
  native Windows artifacts, and validation.
- [Store distribution](../STORE_DISTRIBUTION.md) and
  [Store submission setup](../STORE_SUBMISSION_SETUP.md): Store package
  numbering, submission, and certification.
- [Agent guide: manual gate](../AGENT_GUIDE.md#manual-gate): native evidence
  and verification requirements before publishing.
- [Product site](../../site/README.md): public download links and release-page
  updates.

## Routine app release: build once, publish the tested draft

1. Freeze the app version, the exact merged commit, and the separate Store
   package version. Finalize both release-note locales before running
   `release.yml` once to create the production draft. Record the tag/SHA, run,
   and build flags for each channel.
2. Verify the draft manifest, SHA-256, and updater signatures for both
   architectures. Run the applicable native clean-install and upgrade checks
   on the exact draft artifacts. Record tested-file hashes and the native
   acceptance results. If Store tests require a disposable test signature,
   retain the original unsigned package and record its hash before signing.
3. Compare the uploaded asset names, sizes, and authenticated GitHub SHA-256
   digests with the checksum manifest and the tested files. If a digest is
   missing or differs, read the actual attachment and resolve the discrepancy
   before promotion. Do not download a second complete set solely to rehash
   files already verified, and do not treat a digest as a substitute for
   signature or native installation checks.
4. Promote the same draft assets without rebuilding. Check that GitHub's
   stable Latest release resolves to the new tag and that its versioned
   downloads and updater manifest are live. Keep Store submission separate:
   check the live auto-sync setting and verify the Store package version,
   privacy/listing copy, and both certification fields before submitting.

A standalone preflight is for changes to packaging, runners, or signing, or
for deliberately testing an untagged candidate. Do not run it routinely
before a production draft or publish its ZIPs in place of production assets.

## Release notes and delivery contract

- Before drafting notes or preparing an app release, read
  [Release notes](../RELEASE_NOTES.md#before-drafting). Compare the previous public
  app tag to the exact candidate, account for every meaningful user-facing
  change, and lead with the most noticeable improvement. Verify both languages
  and the in-app and Store previews before running `release.yml`.
- For wording corrections after publication, follow the
  [editorial correction process](../RELEASE_NOTES.md#editorial-corrections-after-publication).
  Preserve the tag and published assets.

- Publish the GitHub release after its candidate, signatures, and native
  checks pass. A pending Partner Center submission, including a listing-only
  change, does not block preparing or publishing GitHub. Protect that
  submission and [resume Store sync separately](../STORE_SUBMISSION_SETUP.md#resume-store-sync-after-an-earlier-submission).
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
  pending submission. Use inventory to select an independent Store package
  version and plan Store submission, not as a GitHub publication gate.
  Store builds exclude the Tauri updater, query native Store package availability only,
  and isolate default config/engine storage from direct installations. Follow
  [Store distribution](../STORE_DISTRIBUTION.md); never publish debug/local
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

- `mirror-release.yml` copies each published stable release to the Cloudflare
  R2 mirror served at `https://dl.shanxin.dev/meowcal-sub/` for users who
  cannot reach GitHub reliably. It downloads the setup EXE, MSI, and portable
  ZIP for both architectures, checks them against the release's
  `SHA256SUMS.txt`, uploads them under `v<version>/`, uploads the Core archives
  that the release pins, checked against its Core lock, under
  `core/v<Core version>/` for the app's own repair, and, only when the
  release is GitHub's latest, uploads a `latest.json` rewritten by
  `scripts/release-mirror.mjs` to point at the mirror. Signatures are unchanged.
  It keeps the three newest versions and ten Core versions. The job stays inert
  until the repository variables `RELEASE_MIRROR_R2_ACCOUNT_ID` and `RELEASE_MIRROR_R2_BUCKET` and the
  secrets `RELEASE_MIRROR_R2_ACCESS_KEY_ID` and
  `RELEASE_MIRROR_R2_SECRET_ACCESS_KEY` (an R2 token limited to that bucket,
  Object Read & Write) all exist. Run it by hand with a version to backfill or
  retry. After each release, update the mirror links in both READMEs with the
  GitHub links.
- `mirror-sub2-model.yml` copies the subtitle matching model that Meowcal Sub 2
  pins to `meowcal-sub-2/engine/` in the same bucket, with the same settings.
  Run it by hand from `main`, and only after Sub 2 pins another model: put the
  new address and SHA-256 in the workflow first. It writes that one file.

## Privileged workflow boundaries

- Packaging, release, preflight, the R2 mirror jobs, and the legacy-bridge job
  that holds `RELEASE_MIRROR_TOKEN` run only when `github.actor` is `PeterShanxin` or
  `ianmeowmeow`. That includes `workflow_dispatch` and `workflow_call`. Host
  trust is those two logins, not write access in general. Forks, Dependabot,
  and any other login must not schedule those jobs. Fork approval does not
  cover a future write login adding a new workflow.
- `release-preflight.yml` runs both package jobs and the same asset, checksum,
  and manifest code the release runs, then stops. Use it to prove a pipeline
  change instead of spending a version number.
- For 0.16.0, use the successful preflight run ID and full commit SHA for
  [installed upgrade validation](../RELEASE_PACKAGING.md#installed-upgrade-validation).
  Keep the four reports with the release evidence.
- Record the separate [fresh x64 setup](../RELEASE_PACKAGING.md#fresh-x64-setup)
  result for the ModelScope fallback and redirected settings checks.
- Release administration and the legacy bridge stay on `ubuntu-latest`: they
  need no Windows toolchain, and release-write permission belongs on the
  narrowest job that can do the work.
