import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  MIRROR_BASE_URL,
  MIRROR_KEY_PREFIX,
  mirrorUpdaterManifest,
  mirroredAssetNames,
  mirroredChecksums,
  mirroredCoreChecksums,
  versionsToPrune,
} from "../../scripts/release-mirror.mjs";

const REPO = "PeterShanxin/Meowcal-Sub";
const GITHUB = `https://github.com/${REPO}/releases/download/v0.16.0`;
const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==";

function githubManifest(overrides = {}) {
  return {
    version: "0.16.0",
    notes: "Fixes",
    pub_date: "2026-12-12T10:00:00Z",
    platforms: {
      "windows-x86_64": {
        signature: SIGNATURE,
        url: `${GITHUB}/Meowcal.Sub_0.16.0_x64-setup.exe`,
      },
      "windows-aarch64": {
        signature: SIGNATURE,
        url: `${GITHUB}/Meowcal.Sub_0.16.0_arm64-setup.exe`,
      },
    },
    ...overrides,
  };
}

describe("mirrored release files", () => {
  it("carries the installer, MSI and portable ZIP for both architectures, and no MSIX", () => {
    expect(mirroredAssetNames("0.16.0")).toEqual([
      "Meowcal.Sub_0.16.0_x64-setup.exe",
      "Meowcal.Sub_0.16.0_x64_en-US.msi",
      "Meowcal.Sub_0.16.0_x64-portable.zip",
      "Meowcal.Sub_0.16.0_arm64-setup.exe",
      "Meowcal.Sub_0.16.0_arm64_en-US.msi",
      "Meowcal.Sub_0.16.0_arm64-portable.zip",
    ]);
  });

  it("refuses a version that could escape the version folder", () => {
    for (const version of ["v0.16.0", "0.16", "../0.16.0", ""]) {
      expect(() => mirroredAssetNames(version)).toThrow(/major\.minor\.patch/);
    }
  });

  it("carries the Core archives that the release pins, with their pinned checksums", () => {
    const lock = JSON.parse(readFileSync("config/meowcal-core.lock.json", "utf8"));
    const { x64, arm64 } = lock.architectures;
    expect(mirroredCoreChecksums(lock)).toBe(
      `${x64.sha256}  ${x64.asset}\n${arm64.sha256}  ${arm64.asset}\n`,
    );
    const altered = (entry) => ({ ...lock, architectures: { ...lock.architectures, x64: entry } });
    expect(() => mirroredCoreChecksums(altered(undefined))).toThrow(/x64/);
    expect(() => mirroredCoreChecksums(altered({ ...x64, asset: "../x.zip" }))).toThrow(/x64/);
    expect(() => mirroredCoreChecksums(altered({ ...x64, sha256: "" }))).toThrow(/SHA-256/);
  });

  it("keeps only the checksums of mirrored files and fails when one is missing", () => {
    const hash = (digit) => digit.repeat(64);
    const lines = mirroredAssetNames("0.16.0").map(
      (name, index) => `${hash(String(index))}  ${name}`,
    );
    const sums = [...lines, `${hash("f")}  MeowcalSub-1.0.12.0-x64-Release.msix`].join("\r\n");

    const mirrored = mirroredChecksums(sums, "0.16.0");
    expect(mirrored.trim().split("\n")).toEqual(lines);
    expect(mirrored).not.toContain("msix");
    expect(() => mirroredChecksums(lines.slice(1).join("\n"), "0.16.0")).toThrow(
      /no checksum for Meowcal\.Sub_0\.16\.0_x64-setup\.exe/,
    );
  });
});

describe("mirror updater manifest", () => {
  it("moves each installer URL to the mirror and keeps GitHub's signatures", () => {
    const mirrored = mirrorUpdaterManifest(githubManifest(), { version: "0.16.0", repo: REPO });

    expect(mirrored.platforms["windows-x86_64"]).toEqual({
      signature: SIGNATURE,
      url: "https://dl.shanxin.dev/meowcal-sub/v0.16.0/Meowcal.Sub_0.16.0_x64-setup.exe",
    });
    expect(mirrored.platforms["windows-aarch64"].url).toBe(
      "https://dl.shanxin.dev/meowcal-sub/v0.16.0/Meowcal.Sub_0.16.0_arm64-setup.exe",
    );
    expect(mirrored.platforms["windows-aarch64"].signature).toBe(SIGNATURE);
    expect(mirrored.version).toBe("0.16.0");
    expect(mirrored.notes).toBe("Fixes");
  });

  it("refuses a manifest for another version", () => {
    expect(() =>
      mirrorUpdaterManifest(githubManifest({ version: "0.15.0" }), {
        version: "0.16.0",
        repo: REPO,
      }),
    ).toThrow(/declares 0\.15\.0/);
  });

  it("refuses a manifest that does not point at this release's installers", () => {
    const elsewhere = githubManifest();
    elsewhere.platforms["windows-x86_64"].url =
      "https://example.com/Meowcal.Sub_0.16.0_x64-setup.exe";
    expect(() => mirrorUpdaterManifest(elsewhere, { version: "0.16.0", repo: REPO })).toThrow(
      /does not point at this release's installer/,
    );

    const msi = githubManifest();
    msi.platforms["windows-aarch64"].url = `${GITHUB}/Meowcal.Sub_0.16.0_arm64_en-US.msi`;
    expect(() => mirrorUpdaterManifest(msi, { version: "0.16.0", repo: REPO })).toThrow(
      /does not point at this release's installer/,
    );

    const renamed = githubManifest();
    renamed.platforms["windows-aarch64"].url = `${GITHUB}/Other_0.16.0_arm64-setup.exe`;
    expect(() => mirrorUpdaterManifest(renamed, { version: "0.16.0", repo: REPO })).toThrow(
      /does not carry/,
    );
  });

  it("refuses a manifest missing a platform or a signature", () => {
    const missing = githubManifest();
    delete missing.platforms["windows-aarch64"];
    expect(() => mirrorUpdaterManifest(missing, { version: "0.16.0", repo: REPO })).toThrow(
      /no windows-aarch64 entry/,
    );

    const unsigned = githubManifest();
    unsigned.platforms["windows-x86_64"].signature = " ";
    expect(() => mirrorUpdaterManifest(unsigned, { version: "0.16.0", repo: REPO })).toThrow(
      /no updater signature/,
    );
  });

  it("serves the manifest at the exact URL the app's updater asks the mirror for", () => {
    // The app and the workflow each name the mirror; a drift between them
    // would leave mainland users with a fallback that never answers.
    const rust = readFileSync(
      new URL("../../src-tauri/src/update_mirror.rs", import.meta.url),
      "utf8",
    );
    const declared = rust.match(/pub const MIRROR_MANIFEST_URL: &str = "([^"]+)";/)?.[1];
    expect(declared).toBe(`${MIRROR_BASE_URL}/latest.json`);
    expect(new URL(MIRROR_BASE_URL).pathname).toBe(`/${MIRROR_KEY_PREFIX}`);
  });
});

describe("mirror pruning", () => {
  it("keeps the newest versions by number, not by name", () => {
    const listing = ["v0.9.0/", "v0.16.0/", "v0.10.2/", "v0.15.1/", "v0.15.0/", "latest.json", ""];
    expect(versionsToPrune(listing, { keep: 3, current: "0.16.0" })).toEqual(["0.10.2", "0.9.0"]);
  });

  it("never deletes the version latest.json points at, even when it is not the newest", () => {
    const listing = ["v0.13.0/", "v0.14.0/", "v0.15.0/", "v0.16.0/"];
    expect(versionsToPrune(listing, { keep: 2, current: "0.13.0" })).toEqual(["0.14.0"]);
  });

  it("leaves folders it did not create and rejects a bad keep count", () => {
    expect(
      versionsToPrune(["notes/", "v1.0/", "v0.16.0/"], { keep: 1, current: "0.16.0" }),
    ).toEqual([]);
    expect(() => versionsToPrune([], { keep: 0, current: "0.16.0" })).toThrow(/--keep/);
  });
});
