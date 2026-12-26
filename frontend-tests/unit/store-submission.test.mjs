import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertApp,
  createStoreClient,
  safeFailure,
  stageDraft,
  submitRelease,
  reportSubmissionStatus,
  reportSubmissionInventory,
  updateSubmission,
} from "../../scripts/store-submission.mjs";
import {
  assertPackageChecksums,
  chineseStoreReleaseNotes,
  parseChecksums,
  prepareRelease,
  storeReleaseNotes,
  validateRelease,
} from "../../scripts/store-release-assets.mjs";

const release = {
  storeVersion: "1.0.1.0",
  notes: "Changes in 0.8.7",
  chineseNotes: "0.8.7 的更新",
};
const releaseNotes = (tag) =>
  readFileSync(new URL(`../../docs/releases/${tag}.md`, import.meta.url), "utf8");
function published() {
  return {
    id: "1",
    status: "Published",
    pricing: { priceId: "Free", other: "preserved" },
    visibility: "Public",
    targetPublishMode: "Manual",
    notesForCertification: "Keep this",
    applicationPackages: [{ fileName: "old.msix", fileStatus: "Uploaded", version: "1.0.0.0" }],
    listings: {
      "en-us": {
        baseListing: {
          title: "Meowcal",
          description: "Original",
          images: [
            { imageType: "Screenshot", fileName: "screen.png", fileStatus: "Uploaded" },
            { imageType: "Icon", fileName: "old.png", fileStatus: "Uploaded" },
          ],
        },
      },
    },
  };
}
function app(pending = null) {
  return {
    id: "9NNK2X23VLWT",
    packageIdentityName: "ShanxinLi.MeowcalSub",
    publisherName: "CN=FCD37627-8F13-4157-933C-E729F9F08408",
    lastPublishedApplicationSubmission: { id: "1" },
    pendingApplicationSubmission: pending,
  };
}

describe("draft protection and metadata", () => {
  it("rejects a pre-existing draft before creating anything", async () => {
    const calls = [];
    const client = {
      authenticate: async () => calls.push("auth"),
      getApp: async () => app({ id: "2" }),
      create: async () => calls.push("create"),
    };
    await expect(
      stageDraft(client, release, { bytes: Buffer.alloc(1) }, { stage: true }),
    ).rejects.toThrow("existing_submission_protected");
    expect(calls).toEqual(["auth"]);
  });
  it("rejects an identity or version mismatch", () => {
    expect(() => assertApp({ ...app(), publisherName: "CN=Wrong" })).toThrow(
      "store_app_identity_mismatch",
    );
    expect(() =>
      updateSubmission(
        { ...published(), status: "PendingCommit" },
        { ...release, storeVersion: "1.0.0.0" },
      ),
    ).toThrow("store_version_not_increasing");
  });
  it("rejects overlong Store notes before a draft is created", async () => {
    const calls = [];
    const client = {
      authenticate: async () => {},
      getApp: async () => app(),
      getSubmission: async () => published(),
      create: async () => calls.push("create"),
    };
    await expect(
      stageDraft(client, { ...release, notes: "x".repeat(1501) }, {}, { stage: true }),
    ).rejects.toThrow("store_release_notes_invalid");
    expect(calls).toEqual([]);
  });
  it("replaces only intended packages, icon and release notes", () => {
    const result = updateSubmission({ ...published(), status: "PendingCommit" }, release);
    expect(result.applicationPackages.map((pkg) => pkg.fileStatus)).toEqual([
      "PendingDelete",
      "PendingUpload",
      "PendingUpload",
    ]);
    expect(result.applicationPackages.slice(1).map((pkg) => pkg.fileName)).toEqual([
      "MeowcalSub-1.0.1.0-x64-Release.msix",
      "MeowcalSub-1.0.1.0-arm64-Release.msix",
    ]);
    expect(result.listings["en-us"].baseListing.images.map((image) => image.fileStatus)).toEqual([
      "Uploaded",
      "PendingDelete",
      "PendingUpload",
    ]);
    expect(result.listings["en-us"].baseListing.releaseNotes).toBe(release.notes);
    expect(result.pricing).toEqual(published().pricing);
    expect(result.notesForCertification).toBe("Keep this");
    expect(result.visibility).toBe("Public");
  });
  it("never exposes a commit mode", async () => {
    const calls = [];
    await expect(
      stageDraft(
        { authenticate: () => calls.push("auth") },
        release,
        {},
        { stage: true, commit: true },
      ),
    ).rejects.toThrow("commit_forbidden");
    expect(calls).toEqual([]);
  });
  it("leaves a created draft uncommitted after a partial upload", async () => {
    const calls = [];
    let created = false;
    const client = {
      authenticate: async () => calls.push("auth"),
      getApp: async () => app(created ? { id: "2" } : null),
      getSubmission: async () => published(),
      create: async () => {
        created = true;
        calls.push("create");
        return { ...published(), id: "2", status: "PendingCommit", fileUploadUrl: "sas" };
      },
      update: async () => calls.push("update"),
      upload: async () => {
        calls.push("upload");
        throw Error("partial_upload_draft_retained");
      },
    };
    const ids = [];
    await expect(
      stageDraft(
        client,
        release,
        { bytes: Buffer.from("zip") },
        { stage: true, onCreated: (id) => ids.push(id) },
      ),
    ).rejects.toThrow("partial_upload_draft_retained");
    expect(calls).toEqual(["auth", "create", "update", "upload"]);
    expect(ids).toEqual(["2"]);
  });
  it("gives Chinese listings the Chinese notes and every other listing the English ones", () => {
    const submission = { ...published(), status: "PendingCommit" };
    for (const locale of ["zh-cn", "ja-jp"]) {
      submission.listings[locale] = structuredClone(submission.listings["en-us"]);
    }
    const { listings } = updateSubmission(submission, release);
    expect(listings["zh-cn"].baseListing.releaseNotes).toBe(release.chineseNotes);
    expect(listings["en-us"].baseListing.releaseNotes).toBe(release.notes);
    expect(listings["ja-jp"].baseListing.releaseNotes).toBe(release.notes);
    expect(() => updateSubmission(submission, { ...release, chineseNotes: undefined })).toThrow(
      "store_release_notes_invalid",
    );
  });
  it("stages only the new draft after rechecking ownership and preserves listing metadata", async () => {
    const calls = [];
    let created = false;
    let updated;
    const client = {
      authenticate: async () => calls.push("auth"),
      getApp: async () => {
        calls.push("app");
        return app(created ? { id: "2" } : null);
      },
      getSubmission: async (id) => {
        calls.push(`submission:${id}`);
        if (id === "1") return published();
        return updated;
      },
      create: async () => {
        calls.push("create");
        created = true;
        return { ...published(), id: "2", status: "PendingCommit", fileUploadUrl: "sas" };
      },
      update: async (id, body) => {
        calls.push(`update:${id}`);
        updated = body;
      },
      upload: async () => calls.push("upload"),
    };
    const result = await stageDraft(
      client,
      release,
      { bytes: Buffer.from("zip") },
      { stage: true },
    );
    expect(result).toEqual({
      productId: "9NNK2X23VLWT",
      submissionId: "2",
      status: "PendingCommit",
      committed: false,
    });
    expect(calls).toEqual([
      "auth",
      "app",
      "submission:1",
      "app",
      "create",
      "app",
      "update:2",
      "upload",
      "submission:2",
    ]);
    expect(updated.listings["en-us"].baseListing.title).toBe("Meowcal");
    expect(updated.listings["en-us"].baseListing.description).toBe("Original");
    expect(updated.pricing.other).toBe("preserved");
  });
  it("stops if another submission appears during preparation", async () => {
    const calls = [];
    const client = {
      authenticate: async () => {},
      getApp: async () => {
        calls.push("app");
        return app(calls.length > 1 ? { id: "existing" } : null);
      },
      getSubmission: async () => published(),
      create: async () => calls.push("create"),
    };
    await expect(stageDraft(client, release, {}, { stage: true })).rejects.toThrow(
      "existing_submission_protected",
    );
    expect(calls).toEqual(["app", "app"]);
  });
});

describe("automatic release submission", () => {
  it("commits the verified new draft with immediate publication mode", async () => {
    const calls = [];
    let created = false;
    let updated;
    const client = {
      authenticate: async () => calls.push("auth"),
      getApp: async () => app(created ? { id: "2" } : null),
      getSubmission: async (id) => (id === "1" ? published() : updated),
      create: async () => {
        created = true;
        calls.push("create");
        return { ...published(), id: "2", status: "PendingCommit", fileUploadUrl: "sas" };
      },
      update: async (_id, body) => {
        updated = body;
        calls.push("update");
      },
      upload: async () => calls.push("upload"),
      commit: async () => {
        calls.push("commit");
        return { status: "CommitStarted" };
      },
    };
    const result = await submitRelease(client, release, { bytes: Buffer.from("zip") });
    expect(result).toEqual({ submissionId: "2", status: "CommitStarted", reused: false });
    expect(updated.targetPublishMode).toBe("Immediate");
    expect(calls).toEqual(["auth", "create", "update", "upload", "commit"]);
  });
  it("never modifies a pre-existing manual draft", async () => {
    const calls = [];
    const client = {
      authenticate: async () => {},
      getApp: async () => app({ id: "2" }),
      getSubmission: async () => published(),
      create: async () => calls.push("create"),
      commit: async () => calls.push("commit"),
    };
    await expect(submitRelease(client, release, {})).rejects.toThrow(
      "existing_submission_protected",
    );
    expect(calls).toEqual([]);
  });
  it("reports a matching in-flight submission without committing again", async () => {
    const calls = [];
    const pending = updateSubmission(
      { ...published(), id: "2", status: "PendingCommit" },
      release,
      "Immediate",
    );
    const client = {
      authenticate: async () => {},
      getApp: async () => app({ id: "2" }),
      getSubmission: async () => pending,
      getStatus: async () => ({ status: "Certification" }),
      create: async () => calls.push("create"),
      commit: async () => calls.push("commit"),
    };
    expect(await submitRelease(client, release, {})).toEqual({
      submissionId: "2",
      status: "Certification",
      reused: true,
    });
    expect(calls).toEqual([]);
  });
  it.each(["Certification", "Published"])(
    "recognizes exact older Store notes during %s",
    async (status) => {
      const previous = { ...release, legacyNotes: "Old notes with links" };
      const prior = updateSubmission(
        { ...published(), status: "PendingCommit" },
        release,
        "Immediate",
      );
      prior.applicationPackages = prior.applicationPackages.filter(
        (pkg) => pkg.fileStatus === "PendingUpload",
      );
      for (const pkg of prior.applicationPackages) pkg.version = release.storeVersion;
      prior.listings["en-us"].baseListing.releaseNotes = previous.legacyNotes;
      prior.status = status;
      const client = {
        authenticate: async () => {},
        getApp: async () => app(status === "Published" ? null : { id: prior.id }),
        getSubmission: async () => prior,
        getStatus: async () => ({ status }),
      };
      expect(await submitRelease(client, previous, {})).toEqual({
        submissionId: prior.id,
        status,
        reused: true,
      });
      prior.listings["en-us"].baseListing.releaseNotes += " edited";
      await expect(submitRelease(client, previous, {})).rejects.toThrow(
        status === "Published" ? "store_version_not_increasing" : "existing_submission_protected",
      );
    },
  );
  it("recognizes its bilingual submission and an earlier one that is English throughout", async () => {
    const submission = { ...published(), id: "2", status: "PendingCommit" };
    submission.listings["zh-cn"] = structuredClone(submission.listings["en-us"]);
    const pending = updateSubmission(submission, release, "Immediate");
    const client = {
      authenticate: async () => {},
      getApp: async () => app({ id: "2" }),
      getSubmission: async () => pending,
      getStatus: async () => ({ status: "Certification" }),
    };
    const chinese = pending.listings["zh-cn"].baseListing;
    expect((await submitRelease(client, release, {})).reused).toBe(true);
    chinese.releaseNotes = release.notes;
    expect((await submitRelease(client, release, {})).reused).toBe(true);
    chinese.releaseNotes = "Edited by hand";
    await expect(submitRelease(client, release, {})).rejects.toThrow(
      "existing_submission_protected",
    );
  });
  it("does not treat a different published release with the same Store version as its own", async () => {
    const prior = {
      ...published(),
      applicationPackages: [
        { fileName: "other.msix", version: release.storeVersion, fileStatus: "Uploaded" },
      ],
    };
    const client = {
      authenticate: async () => {},
      getApp: async () => app(),
      getSubmission: async () => prior,
    };
    await expect(submitRelease(client, release, {})).rejects.toThrow(
      "store_version_not_increasing",
    );
  });
  it("checks status after an ambiguous commit response without posting a second commit", async () => {
    let created = false;
    let updated;
    let commits = 0;
    const client = {
      authenticate: async () => {},
      getApp: async () => app(created ? { id: "2" } : null),
      getSubmission: async (id) => (id === "1" ? published() : updated),
      create: async () => {
        created = true;
        return { ...published(), id: "2", status: "PendingCommit" };
      },
      update: async (_id, body) => {
        updated = body;
      },
      upload: async () => {},
      commit: async () => {
        commits++;
        throw Error("network timeout");
      },
      getStatus: async () => ({ status: "PreProcessing" }),
    };
    expect((await submitRelease(client, release, {})).status).toBe("PreProcessing");
    expect(commits).toBe(1);
  });
  it("reports certification failure by stable code without exposing status details", async () => {
    const client = {
      authenticate: async () => {},
      getApp: async () => app({ id: "2" }),
      getStatus: async () => ({
        status: "CertificationFailed",
        statusDetails: { errors: ["private"] },
      }),
    };
    const error = await reportSubmissionStatus(client).catch((caught) => caught);
    expect(safeFailure(error)).toBe("store_certificationfailed");
    expect(safeFailure(error)).not.toContain("private");
  });
  it("reads published package versions and absence of a pending draft without writing", async () => {
    const calls = [];
    const client = {
      authenticate: async () => calls.push("authenticate"),
      getApp: async () => {
        calls.push("getApp");
        return app();
      },
      getSubmission: async (id) => {
        calls.push(`getSubmission:${id}`);
        return {
          ...published(),
          applicationPackages: [{ version: "1.0.0.0" }, { version: "1.0.0.0" }],
        };
      },
      create: async () => calls.push("create"),
      commit: async () => calls.push("commit"),
    };
    expect(await reportSubmissionInventory(client)).toEqual({
      productId: "9NNK2X23VLWT",
      publishedSubmissionId: "1",
      publishedPackageVersions: ["1.0.0.0"],
      pendingSubmissionId: null,
      pendingStatus: null,
    });
    expect(calls).toEqual(["authenticate", "getApp", "getSubmission:1"]);
  });
  it("reports a pending submission without echoing its metadata", async () => {
    const client = {
      authenticate: async () => {},
      getApp: async () => app({ id: "2" }),
      getSubmission: async (id) =>
        id === "1" ? published() : { status: "PendingCommit", privateNotes: "do-not-log" },
    };
    const result = await reportSubmissionInventory(client);
    expect(result.pendingSubmissionId).toBe("2");
    expect(result.pendingStatus).toBe("PendingCommit");
    expect(JSON.stringify(result)).not.toContain("do-not-log");
  });
  it("uses only the product-scoped status and commit endpoints", async () => {
    const requests = [];
    const credentials = {
      AZURE_AD_TENANT_ID: "a".repeat(36),
      AZURE_AD_APPLICATION_CLIENT_ID: "b".repeat(36),
      AZURE_AD_APPLICATION_SECRET: "mock-secret",
      SELLER_ID: "mock-seller",
    };
    const client = createStoreClient(credentials, async (url, options) => {
      requests.push([url, options.method]);
      return {
        ok: true,
        json: async () =>
          new URL(url).hostname === "login.microsoftonline.com"
            ? { access_token: "mock-token" }
            : { status: "CommitStarted" },
      };
    });
    await client.authenticate();
    expect((await client.commit("2")).status).toBe("CommitStarted");
    expect((await client.getStatus("2")).status).toBe("CommitStarted");
    expect(requests.slice(1)).toEqual([
      [
        "https://manage.devcenter.microsoft.com/v1.0/my/applications/9NNK2X23VLWT/submissions/2/commit",
        "POST",
      ],
      [
        "https://manage.devcenter.microsoft.com/v1.0/my/applications/9NNK2X23VLWT/submissions/2/status",
        "GET",
      ],
    ]);
    expect(() => client.commit("other")).toThrow("invalid_submission_id");
  });
});

describe("release and transport boundaries", () => {
  const tag = "v0.8.7";
  const sha = "a".repeat(40);
  const names = [
    "latest.json",
    "SHA256SUMS.txt",
    ...["x64", "arm64"].flatMap((arch) => [
      `Meowcal.Sub_0.8.7_${arch}-setup.exe`,
      `Meowcal.Sub_0.8.7_${arch}_en-US.msi`,
      `MeowcalSub-1.0.1.0-${arch}-Release.msix`,
    ]),
  ];
  const assets = names.map((name, index) => ({
    name,
    id: index + 1,
    size: 10,
    digest: `sha256:${"a".repeat(64)}`,
  }));
  const fixture = {
    tag_name: tag,
    target_commitish: "main",
    draft: false,
    prerelease: false,
    published_at: "2026-09-30T00:00:00Z",
    html_url: `https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/${tag}`,
    assets,
  };
  it("derives bounded Store highlights from the exact release notes", () => {
    const notes = `# Meowcal Sub ${tag}\n## Fixes and improvements\n- First fix.\n- ${"Long but accurate detail. ".repeat(100)}\n## Validation\n- Test evidence.`;
    const summary = storeReleaseNotes(notes, tag);
    expect(summary).toContain("- First fix.");
    expect(summary).not.toContain("Test evidence");
    expect(summary.length).toBeLessThanOrEqual(1500);
    expect(summary).toContain(`/releases/tag/${tag}`);
  });
  it("leads the Store text with plain-text highlights, then fixes", () => {
    const summary = storeReleaseNotes(releaseNotes("v0.9.0"), "v0.9.0");
    const lines = summary.split("\n");
    expect(lines[1]).toBe(
      "- PP-OCRv6 text recognition. Runs on your PC inside Meowcal Core and reads Chinese, Japanese, English, Spanish, French and German without a Windows language pack (#59).",
    );
    expect(lines).toContain(
      "- One-choice profiles. Settings → Profile offers Automatic (PP-OCRv6, translation on the graphics card when it can) and Compatibility (Windows OCR, translation on the CPU). The individual choices are under Advanced. Korean subtitles always use Windows OCR.",
    );
    expect(summary.indexOf("- Exit from the overlay.")).toBeLessThan(
      summary.indexOf("- When translation only falls behind"),
    );
    expect(summary).not.toMatch(/\*\*|\p{Extended_Pictographic}/u);
    expect(summary).not.toContain("Known limitations");
    expect(summary.length).toBeLessThanOrEqual(1500);
    expect(lines.at(-1)).toBe(
      "Full release notes: https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.9.0",
    );
  });
  it("fits all four v0.19.0 highlights without linked references in the Store", () => {
    const summary = storeReleaseNotes(releaseNotes("v0.19.0"), "v0.19.0");
    expect.soft(summary).not.toContain("[#");
    expect.soft(summary).toContain("First setup that tells you where it is.");
    expect(summary).not.toMatch(/, *$/m);
    expect(summary.length).toBeLessThanOrEqual(1500);
    expect(summary).toMatch(/Full release notes: .*\/releases\/tag\/v0\.19\.0$/);
  });
  it("writes the Chinese Store text from the same v0.19.0 entries as the English one", () => {
    const tag = "v0.19.0";
    const english = storeReleaseNotes(releaseNotes(tag), tag).split("\n");
    const chinese = chineseStoreReleaseNotes(
      releaseNotes(`${tag}.zh-CN`),
      releaseNotes(tag),
      tag,
    ).split("\n");
    expect(chinese).toHaveLength(english.length);
    expect(chinese[0]).toBe("妙影 v0.19.0 更新亮点：");
    expect(chinese[2]).toBe(
      "- 字幕颜色：在「字幕样式」页或翻译岛里，可以选白、黄、蓝、灰四种文字颜色。背景不透明度调低时，文字会自动加上描边，在亮的画面上也看得清。",
    );
    expect(chinese[6]).toBe("- 暂停视频时，自动找到的区域会保留译文。");
    expect(chinese.at(-1)).toBe(
      "完整更新说明：https://github.com/PeterShanxin/Meowcal-Sub/blob/v0.19.0/docs/releases/v0.19.0.zh-CN.md",
    );
  });
  it("stops when the Chinese notes list different entries or overflow the Store field", () => {
    const english = "## ✨ Highlights\n- 🎯 **A.** B.\n\n## Fixes and improvements\n- C.";
    const chinese = "## ✨ 亮点\n- 🎯 **甲。** 乙。\n\n## 修复与改进\n- 丙。";
    expect(chineseStoreReleaseNotes(chinese, english, tag)).toContain("- 甲：乙。\n- 丙。\n");
    for (const changed of [
      chinese.replace("亮点", "主要更新"),
      chinese.replace("- 丙。", "- 丙。\n- 丁。"),
    ]) {
      expect(() => chineseStoreReleaseNotes(changed, english, tag)).toThrow(
        "store_chinese_release_notes_mismatch",
      );
    }
    expect(() =>
      chineseStoreReleaseNotes(chinese.replace("丙", "丙".repeat(1500)), english, tag),
    ).toThrow("store_chinese_release_notes_too_long");
  });
  it("builds both Store texts for the version being prepared", () => {
    const { version } = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    );
    const current = `v${version}`;
    expect(
      chineseStoreReleaseNotes(releaseNotes(`${current}.zh-CN`), releaseNotes(current), current),
    ).toContain(`/${current}.zh-CN.md`);
  });
  it("drops references in parentheses and keeps the sentence's period", () => {
    const summary = storeReleaseNotes(releaseNotes("v0.12.2"), "v0.12.2");
    expect(summary).not.toContain("[#");
    expect(summary).toMatch(/within 0\.85 seconds in each mode\.$/m);
  });
  it("builds the Store text from fixes alone when the notes have no highlights", () => {
    const summary = storeReleaseNotes(releaseNotes("v0.8.8"), "v0.8.8");
    expect(summary.split("\n")[1]).toMatch(/^- Stop finishes the previous capture session/);
    expect(summary).not.toContain("## ");
    expect(() =>
      storeReleaseNotes("# Meowcal Sub v0.9.0\n## ✨ Highlights\n- 🎯 **A.** B.", "v0.9.0"),
    ).toThrow("store_release_notes_missing");
  });
  it("requires exactly the canonical published assets, names and digests", () => {
    expect(validateRelease(fixture, tag, sha).storeVersion).toBe("1.0.1.0");
    expect(() => validateRelease({ ...fixture, assets: assets.slice(1) }, tag, sha)).toThrow(
      "release_assets_unexpected",
    );
    expect(() =>
      validateRelease({ ...fixture, assets: [...assets, { ...assets[0], id: 99 }] }, tag, sha),
    ).toThrow();
    expect(() =>
      validateRelease(
        { ...fixture, assets: assets.map((asset) => ({ ...asset, digest: null })) },
        tag,
        sha,
      ),
    ).toThrow("release_digest_missing");
    expect(() => validateRelease({ ...fixture, target_commitish: "other" }, tag, sha)).toThrow(
      "release_identity_invalid",
    );
  });
  it("rejects missing and mismatched release checksums", () => {
    expect(() => parseChecksums("", 6)).toThrow("release_checksums_invalid");
    const records = assets.filter((asset) => /\.(msix|msi)$|-setup\.exe$/.test(asset.name));
    const files = new Map([
      [
        "SHA256SUMS.txt",
        Buffer.from(records.map((asset) => `${"b".repeat(64)}  ${asset.name}`).join("\n")),
      ],
    ]);
    expect(() => assertPackageChecksums(validateRelease(fixture, tag, sha), files)).toThrow(
      "release_checksums_mismatch",
    );
  });
  it("redacts HTTP responses, SAS URLs and credentials from failures", async () => {
    const secret = "private-secret-value";
    const credentials = {
      AZURE_AD_TENANT_ID: "a".repeat(36),
      AZURE_AD_APPLICATION_CLIENT_ID: "b".repeat(36),
      AZURE_AD_APPLICATION_SECRET: secret,
      SELLER_ID: "seller",
    };
    const client = createStoreClient(credentials, async () => {
      throw Error(`SAS and ${secret}`);
    });
    const error = await client.authenticate().catch((caught) => caught);
    expect(safeFailure(error)).toBe("authentication_failed");
    expect(safeFailure(error)).not.toContain(secret);
    expect(safeFailure(Error(`SAS and ${secret}`))).toBe("unexpected_failure_redacted");
  });
  it("detects a partial Azure upload and never logs the SAS URL", async () => {
    const calls = [];
    const credentials = {
      AZURE_AD_TENANT_ID: "a".repeat(36),
      AZURE_AD_APPLICATION_CLIENT_ID: "b".repeat(36),
      AZURE_AD_APPLICATION_SECRET: "private-secret-value",
      SELLER_ID: "seller",
    };
    const client = createStoreClient(credentials, async (url, options) => {
      calls.push(options.method);
      expect(url).toContain("blob.core.windows.net");
      return {
        ok: true,
        headers: new Map([
          ["content-length", "2"],
          ["content-md5", "digest"],
        ]),
      };
    });
    const sas = "https://storage.blob.core.windows.net/ingestion/123?sig=private-sas";
    const error = await client
      .upload(sas, Buffer.from("three"), "digest")
      .catch((caught) => caught);
    expect(calls).toEqual(["PUT", "HEAD"]);
    expect(safeFailure(error)).toBe("partial_upload_draft_retained");
    expect(safeFailure(error)).not.toContain("private-sas");
  });
  it.each(["0.8.7", "0.11.9", "0.12.1"])(
    "prepares only checksum-bound GitHub assets and tagged source for v%s",
    async (version) => {
      const tag = `v${version}`;
      const portable = version === "0.12.1";
      const names = [
        ...fixture.assets.map(({ name }) => name.replace("0.8.7", version)),
        ...(portable
          ? ["x64", "arm64"].map((arch) => `Meowcal.Sub_${version}_${arch}-portable.zip`)
          : []),
      ];
      const fileBytes = new Map();
      const payloadNames = names.filter(
        (name) => name !== "SHA256SUMS.txt" && name !== "latest.json",
      );
      for (const name of payloadNames) fileBytes.set(name, Buffer.from(`asset:${name}`));
      fileBytes.set(
        "SHA256SUMS.txt",
        Buffer.from(
          payloadNames
            .map(
              (name) =>
                `${createHash("sha256").update(fileBytes.get(name)).digest("hex")}  ${name}`,
            )
            .join("\n"),
        ),
      );
      fileBytes.set(
        "latest.json",
        Buffer.from(
          JSON.stringify({
            version,
            platforms: {
              "windows-x86_64": {
                url: `https://github.com/PeterShanxin/Meowcal-Sub/releases/download/${tag}/Meowcal.Sub_${version}_x64-setup.exe`,
                signature: "sig",
              },
              "windows-aarch64": {
                url: `https://github.com/PeterShanxin/Meowcal-Sub/releases/download/${tag}/Meowcal.Sub_${version}_arm64-setup.exe`,
                signature: "sig",
              },
            },
          }),
        ),
      );
      const releaseAssets = names.map((name, index) => ({
        name,
        id: index + 1,
        size: fileBytes.get(name).length,
        digest: `sha256:${createHash("sha256").update(fileBytes.get(name)).digest("hex")}`,
      }));
      if (portable) {
        const zip = names.at(-1);
        const candidate = {
          ...fixture,
          tag_name: tag,
          html_url: fixture.html_url.replace("v0.8.7", tag),
          assets: releaseAssets,
        };
        expect(releaseAssets).toHaveLength(10);
        const verified = validateRelease(candidate, tag, sha);
        expect(() => assertPackageChecksums(verified, fileBytes)).not.toThrow();
        for (const assets of [
          releaseAssets.slice(0, -1),
          [...releaseAssets.slice(0, -1), { ...releaseAssets.at(-1), name: "bad-portable.zip" }],
          [...releaseAssets, { ...releaseAssets.at(-1), id: 99, name: "extra-portable.zip" }],
        ]) {
          expect(() => validateRelease({ ...candidate, assets }, tag, sha)).toThrow(
            "release_assets_unexpected",
          );
        }
        const wrongDigest = releaseAssets.map((asset) =>
          asset.name === zip ? { ...asset, digest: `sha256:${"b".repeat(64)}` } : asset,
        );
        expect(() =>
          assertPackageChecksums(
            validateRelease({ ...candidate, assets: wrongDigest }, tag, sha),
            fileBytes,
          ),
        ).toThrow("release_checksums_mismatch");
      }
      const logo = Buffer.alloc(32);
      Buffer.from("89504e470d0a1a0a", "hex").copy(logo);
      logo.writeUInt32BE(300, 16);
      logo.writeUInt32BE(300, 20);
      const reference = "[#42](https://github.com/PeterShanxin/Meowcal-Sub/issues/42)";
      const sources = new Map([
        ["src-tauri/tauri.conf.json", Buffer.from(JSON.stringify({ version }))],
        [
          `docs/releases/${tag}.md`,
          Buffer.from(`# Meowcal Sub ${tag}\n## Fixes and improvements\n- Fixes ${reference}`),
        ],
        [
          `docs/releases/${tag}.zh-CN.md`,
          Buffer.from(`# Meowcal Sub ${tag}\n## 修复与改进\n- 修复。${reference}`),
        ],
        ["docs/assets/store-listing-logo-300.png", logo],
        ...["Square150x150Logo.png", "Square44x44Logo.png", "StoreLogo.png"].map((name) => [
          `src-tauri/icons/${name}`,
          Buffer.from(name),
        ]),
      ]);
      const requested = [];
      const client = {
        json: async (url) => {
          requested.push(url);
          if (url.startsWith("/git/ref/")) return { object: { type: "commit", sha } };
          return {
            ...fixture,
            tag_name: tag,
            html_url: fixture.html_url.replace("v0.8.7", tag),
            body: sources.get(`docs/releases/${tag}.md`).toString("utf8"),
            assets: releaseAssets,
          };
        },
        source: async (_commit, name) => sources.get(name),
        asset: async (asset) => fileBytes.get(asset.name),
      };
      const { mkdtemp, readdir } = await import("node:fs/promises");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");
      const directory = await mkdtemp(join(tmpdir(), "store-mock-"));
      let inspected = false;
      const result = await prepareRelease(client, tag, sha, directory, (_dir, version) => {
        inspected = true;
        expect(version).toBe("1.0.1.0");
      });
      expect(result.storeVersion).toBe("1.0.1.0");
      expect(result.notes).toContain("\n- Fixes\n");
      expect(result.chineseNotes).toContain("\n- 修复。\n");
      expect(result.legacyNotes).toBe(result.notes.replace("- Fixes", `- Fixes ${reference}`));
      expect(inspected).toBe(true);
      expect(requested).toEqual([`/git/ref/tags/${tag}`, `/releases/tags/${tag}`]);
      expect(await readdir(directory)).toContain("store-listing-logo-300.png");
    },
  );
});
