import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadBytes, modelFiles, planLocal } from "../../engine/local-models.js";

const LANGUAGES = ["en", "zh", "ja", "ko"];

test("English pairs use one model", () => {
  assert.deepEqual(planLocal("en", "zh"), ["en-zh"]);
  assert.deepEqual(planLocal("ko", "en"), ["ko-en"]);
});

test("pairs without English pivot through it", () => {
  assert.deepEqual(planLocal("ja", "zh"), ["ja-en", "en-zh"]);
  assert.deepEqual(planLocal("zh", "ko"), ["zh-en", "en-ko"]);
});

test("unsupported and same-language pairs have no plan", () => {
  for (const [source, target] of [
    ["en", "fr"],
    ["fr", "zh"],
    ["en", "en"],
    ["zh", "zh"],
    ["en", ""],
  ]) {
    assert.equal(planLocal(source, target), null, `${source} to ${target}`);
  }
});

test("download size covers every file in the plan", () => {
  assert.equal(downloadBytes(["en-zh"]), 36_745_493);
  assert.equal(
    downloadBytes(planLocal("ja", "zh")),
    downloadBytes(["ja-en"]) + downloadBytes(["en-zh"]),
  );
});

test("every planned file is pinned by URL, size, and checksum", () => {
  for (const source of LANGUAGES) {
    for (const target of LANGUAGES.filter((language) => language !== source)) {
      for (const file of planLocal(source, target).flatMap(modelFiles)) {
        assert.match(file.url, /^https:\/\/storage\.googleapis\.com\/moz-fx-translations-.+\.gz$/);
        assert.match(file.sha256, /^[0-9a-f]{64}$/);
        assert.ok(file.bytes > 0);
      }
    }
  }
});
