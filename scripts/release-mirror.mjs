#!/usr/bin/env node
// =============================================================================
// RELEASE-MIRROR - what the mainland-friendly download mirror holds
// =============================================================================
// GitHub stays the canonical home of every release. The mirror is a copy of
// the installers, served from a Cloudflare R2 bucket behind dl.shanxin.dev,
// for machines in mainland China where GitHub downloads are unreliable.
//
// This script owns the three decisions the mirror workflow must not get
// wrong, as pure functions it can test:
//   - which release files are mirrored, with the Core archives that the release
//     pins, and their checksums;
//   - the mirror's latest.json: GitHub's own manifest, with each installer URL
//     moved to the mirror. The signatures are GitHub's, unchanged, so the
//     updater still verifies every package against the release key;
//   - which old versions to delete, so the bucket stays inside the free tier.
//
// Usage (each prints to stdout or writes --output):
//   node scripts/release-mirror.mjs assets   --version 0.16.0
//   node scripts/release-mirror.mjs sums     --version 0.16.0 --input SHA256SUMS.txt --output out
//   node scripts/release-mirror.mjs core     --input meowcal-core.lock.json --output out
//   node scripts/release-mirror.mjs manifest --version 0.16.0 --repo owner/name \
//                                            --input latest.json --output out
//   node scripts/release-mirror.mjs prune    --keep 3 --current 0.16.0 < version-list
//                                            (the Core folders take the same command)
//   node scripts/release-mirror.mjs location --output "$GITHUB_OUTPUT"
// =============================================================================

import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { UPDATER_PLATFORMS } from "./build-updater-manifest.mjs";
import { MIRROR_BASE_URL, MIRROR_KEY_PREFIX } from "./mirror-location.mjs";

export { MIRROR_BASE_URL, MIRROR_KEY_PREFIX };

const VERSION = /^\d+\.\d+\.\d+$/;

function requireVersion(version) {
  if (!VERSION.test(version ?? "")) {
    throw new Error(`Version must be major.minor.patch without a v prefix, not '${version}'.`);
  }
}

/**
 * The installer, MSI and portable ZIP for both architectures. MSIX files are
 * left out on purpose: they only install through Microsoft Store.
 */
export function mirroredAssetNames(version) {
  requireVersion(version);
  return Object.keys(UPDATER_PLATFORMS).flatMap((architecture) => [
    `Meowcal.Sub_${version}_${architecture}-setup.exe`,
    `Meowcal.Sub_${version}_${architecture}_en-US.msi`,
    `Meowcal.Sub_${version}_${architecture}-portable.zip`,
  ]);
}

/**
 * The lines of the release's SHA256SUMS.txt that cover mirrored files, so the
 * mirror publishes a checksum file people can check its downloads against.
 * Throws when a mirrored file has no checksum: copying a file nobody can
 * verify is how a corrupted upload would go unnoticed.
 */
export function mirroredChecksums(sumsText, version) {
  const wanted = new Set(mirroredAssetNames(version));
  const found = new Map();
  for (const line of sumsText.split(/\r?\n/)) {
    const match = line.match(/^([0-9a-f]{64}) [ *](.+)$/i);
    if (match && wanted.has(match[2])) found.set(match[2], match[1].toLowerCase());
  }
  const missing = [...wanted].filter((name) => !found.has(name));
  if (missing.length > 0) {
    throw new Error(`SHA256SUMS.txt has no checksum for ${missing.join(", ")}.`);
  }
  return [...wanted].map((name) => `${found.get(name)}  ${name}`).join("\n") + "\n";
}

/**
 * The Core archives that a release pins, as checksum lines. The app's own repair
 * downloads them when its copy of Core is missing or damaged.
 */
export function mirroredCoreChecksums(lock) {
  return Object.keys(UPDATER_PLATFORMS)
    .map((architecture) => {
      const { asset, sha256 } = lock.architectures?.[architecture] ?? {};
      if (asset !== `meowcal-core-v${lock.coreVersion}-windows-${architecture}.zip`)
        throw new Error(`The Core lock has no ${architecture} archive.`);
      if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`${asset} has no SHA-256.`);
      return `${sha256}  ${asset}\n`;
    })
    .join("");
}

/**
 * GitHub's latest.json with each installer URL moved to the mirror.
 *
 * Every entry must point at this release's own GitHub installer before it is
 * moved: a manifest that already points somewhere else is a sign the input is
 * not what the release published, and mirroring it would spread the mistake.
 */
export function mirrorUpdaterManifest(manifest, { version, repo, baseUrl = MIRROR_BASE_URL }) {
  requireVersion(version);
  if (manifest?.version !== version) {
    throw new Error(`latest.json declares ${manifest?.version}, not ${version}.`);
  }
  const githubPrefix = `https://github.com/${repo}/releases/download/v${version}/`;
  const platforms = {};
  for (const platform of Object.values(UPDATER_PLATFORMS)) {
    const entry = manifest.platforms?.[platform];
    if (!entry) throw new Error(`latest.json has no ${platform} entry.`);
    if (typeof entry.signature !== "string" || entry.signature.trim() === "") {
      throw new Error(`${platform} has no updater signature.`);
    }
    if (!entry.url?.startsWith(githubPrefix) || !entry.url.endsWith("-setup.exe")) {
      throw new Error(`${platform} does not point at this release's installer: ${entry.url}`);
    }
    const name = entry.url.slice(githubPrefix.length);
    if (!mirroredAssetNames(version).includes(name)) {
      throw new Error(`${platform} points at ${name}, which the mirror does not carry.`);
    }
    platforms[platform] = { ...entry, url: `${baseUrl}/v${version}/${name}` };
  }
  return { ...manifest, platforms };
}

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

/**
 * Versions to delete from the mirror: everything but the newest `keep`, and
 * never the version the mirror's latest.json points at. Names that are not a
 * version folder are left alone, since this script did not put them there.
 */
export function versionsToPrune(names, { keep, current }) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error("--keep must be a positive integer.");
  requireVersion(current);
  const versions = [
    ...new Set(
      names
        .map((name) => name.trim().replace(/\/$/, ""))
        .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
        .map((name) => name.slice(1)),
    ),
  ].sort((a, b) => compareVersions(b, a));
  return versions.slice(keep).filter((version) => version !== current);
}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    const value = rest[index + 1];
    if (value === undefined) throw new Error(`Missing value for ${flag}`);
    options[flag.slice(2)] = value;
  }
  return { command, options };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function emit(text, output) {
  if (output) await writeFile(output, text, "utf8");
  else process.stdout.write(text);
}

async function main() {
  const { command, options } = parseArguments(process.argv.slice(2));
  switch (command) {
    case "assets":
      return emit(`${mirroredAssetNames(options.version).join("\n")}\n`, options.output);
    case "sums":
      return emit(
        mirroredChecksums(await readFile(options.input, "utf8"), options.version),
        options.output,
      );
    case "core":
      return emit(
        mirroredCoreChecksums(JSON.parse(await readFile(options.input, "utf8"))),
        options.output,
      );
    case "manifest": {
      const manifest = JSON.parse(await readFile(options.input, "utf8"));
      const mirrored = mirrorUpdaterManifest(manifest, {
        version: options.version,
        repo: options.repo,
      });
      return emit(`${JSON.stringify(mirrored, null, 2)}\n`, options.output);
    }
    case "prune": {
      const names = (await readStdin()).split(/\r?\n/);
      const prune = versionsToPrune(names, {
        keep: Number(options.keep),
        current: options.current,
      });
      return emit(prune.map((version) => `v${version}`).join("\n") + (prune.length ? "\n" : ""));
    }
    case "location":
      // For the workflow's shell steps, so the mirror is named in one place.
      return emit(`base_url=${MIRROR_BASE_URL}\nkey_prefix=${MIRROR_KEY_PREFIX}\n`, options.output);
    default:
      throw new Error(
        `Unknown command '${command}'. Use assets, sums, core, manifest, prune or location.`,
      );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
