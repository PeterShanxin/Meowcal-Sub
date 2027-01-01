import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../check-usage-release.mjs", import.meta.url));
const sha = "1".repeat(40);
const release = {
  RELEASE_VERSION: "0.20.1",
  RELEASE_SHA: sha,
  MEOWCAL_USAGE_APPROVED_VERSION: "0.20.1",
  MEOWCAL_USAGE_APPROVED_SHA: sha,
  MEOWCAL_STORE_USAGE_DISCLOSED_VERSION: "0.20.1",
  MEOWCAL_FEEDBACK_URL: "https://example.test",
};

function run(mode, env) {
  return spawnSync(process.execPath, [script, mode], { encoding: "utf8", env });
}

test("release guard accepts exact version, SHA, disclosure and receiver", () => {
  assert.equal(run("release", release).status, 0);
});

for (const [name, value, reason] of [
  ["MEOWCAL_USAGE_APPROVED_VERSION", "", /approved version/i],
  ["MEOWCAL_USAGE_APPROVED_VERSION", "0.20.0", /approved version/i],
  ["MEOWCAL_USAGE_APPROVED_SHA", "2".repeat(40), /approved commit/i],
  ["MEOWCAL_STORE_USAGE_DISCLOSED_VERSION", "", /store disclosure/i],
  ["MEOWCAL_STORE_USAGE_DISCLOSED_VERSION", "0.20.0", /store disclosure/i],
  ["MEOWCAL_FEEDBACK_URL", "", /receiver origin/i],
  ["MEOWCAL_FEEDBACK_URL", "http://example.test", /receiver origin/i],
]) {
  test(`release guard refuses invalid ${name}=${value || "(empty)"}`, () => {
    const result = run("release", { ...release, [name]: value });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, reason);
  });
}

const direct = {
  GITHUB_WORKFLOW_REF:
    "PeterShanxin/Meowcal-Sub/.github/workflows/release.yml@refs/heads/main",
  MEOWCAL_USAGE_RELEASE_VERSION: "0.20.1",
  MEOWCAL_USAGE_ENABLED: "1",
  MEOWCAL_USAGE_RELEASE_CHANNEL: "direct",
  MEOWCAL_FEEDBACK_URL: "https://example.test",
};
const store = {
  ...direct,
  MEOWCAL_USAGE_RELEASE_CHANNEL: "store",
  MEOWCAL_STORE_USAGE_DISCLOSED: "1",
};

test("ordinary preflight retains disabled reporting", () => {
  assert.equal(run("package", { MEOWCAL_USAGE_ENABLED: "0" }).status, 0);
});
test("official direct and Store packages require enabled statistics", () => {
  assert.equal(run("package", direct).status, 0);
  assert.equal(run("package", store).status, 0);
  for (const env of [direct, store]) {
    const result = run("package", { ...env, MEOWCAL_USAGE_ENABLED: "0" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /usage.*disabled/i);
  }
});
test("Store package must retain exact-version disclosure", () => {
  const result = run("package", { ...store, MEOWCAL_STORE_USAGE_DISCLOSED: "0" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /store disclosure/i);
});

test("release package cannot omit the approved version", () => {
  const result = run("package", { ...direct, MEOWCAL_USAGE_RELEASE_VERSION: "" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /usage.*disabled/i);
});

test("receiver removed after approval fails packaging", () => {
  const result = run("package", { ...direct, MEOWCAL_FEEDBACK_URL: "" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /receiver origin/i);
});

test("manual preflight cannot activate reporting", () => {
  const result = run("package", { MEOWCAL_USAGE_ENABLED: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /disabled in preflight/i);
});
