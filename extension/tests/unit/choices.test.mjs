import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { blockedReason, matchLanguage, preferredFrame } from "../../popup/choices.js";

test("picks the reader's own language", () => {
  const tags = ["zh-Hans", "zh-Hant", "en", "ja"];
  assert.equal(matchLanguage(tags, "zh-TW"), "zh-Hant");
  assert.equal(matchLanguage(tags, "zh-CN"), "zh-Hans");
  assert.equal(matchLanguage(tags, "en-GB"), "en");
  assert.equal(matchLanguage(tags, "eo"), "zh-Hans");
});

test("prefers a running session, then readable captions, then the larger video", () => {
  const scan = (frameId, area, captions = [], active = null) => ({
    frameId,
    result: { area, captions, active },
  });
  const captions = [{ label: "English" }];
  assert.equal(preferredFrame([scan(0, 0), scan(1, 900), scan(2, 100)]).frameId, 1);
  assert.equal(preferredFrame([scan(0, 900), scan(1, 100, captions)]).frameId, 1);
  assert.equal(preferredFrame([scan(0, 900, captions), scan(1, 100, [], {})]).frameId, 1);
  assert.equal(preferredFrame([{ frameId: 0, result: null }, scan(3, 5)]).frameId, 3);
});

test("names the most basic thing that is missing", () => {
  const video = { captions: [], picture: true };
  const ready = { checked: { modelInstalled: true } };
  const noModel = { checked: { modelInstalled: false } };
  const noHost = { error: "host-missing" };
  assert.equal(blockedReason({ captions: [], reason: "no-video" }, noHost), "no-video");
  assert.equal(blockedReason(video, noHost), "host-missing");
  assert.equal(blockedReason(video, noModel), "model-missing");
  assert.equal(blockedReason({ captions: [], picture: false }, ready), "picture-blocked");
  assert.equal(blockedReason(video, ready), "");
  assert.equal(blockedReason({ captions: [{}], picture: false }, ready), "");
  assert.equal(blockedReason({ ...video, active: {} }, noHost), "");
});

test("has the same messages in both languages", async () => {
  const [english, chinese] = await Promise.all(
    ["en", "zh_CN"].map(async (locale) => {
      const file = new URL(`../../_locales/${locale}/messages.json`, import.meta.url);
      return Object.keys(JSON.parse(await readFile(file, "utf8")));
    }),
  );
  assert.deepEqual(chinese, english);
});
