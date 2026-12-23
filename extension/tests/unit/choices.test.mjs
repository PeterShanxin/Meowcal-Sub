import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { guessLanguage, preferredFrame, toLanguage } from "../../popup/choices.js";

test("maps language tags to the supported languages", () => {
  assert.equal(toLanguage("en-GB"), "en");
  assert.equal(toLanguage("zh-Hant"), "zh");
  assert.equal(toLanguage("fr"), undefined);
  assert.equal(toLanguage(""), undefined);
  assert.equal(toLanguage("jpn"), "ja");
  assert.equal(toLanguage("not a tag"), undefined);
});

test("guesses the language of an unlabelled subtitle", () => {
  const unsure = { isReliable: false, languages: [] };
  assert.equal(guessLanguage("台所のテーブル", unsure), "ja");
  assert.equal(guessLanguage("最后一班车", unsure), "zh");
  assert.equal(guessLanguage("어디야?", unsure), "ko");
  assert.equal(guessLanguage("We should", unsure), "en");
  const french = { isReliable: true, languages: [{ language: "fr" }] };
  assert.equal(guessLanguage("Le dernier train part à neuf heures.", french), undefined);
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

test("has the same messages in both languages", async () => {
  const [english, chinese] = await Promise.all(
    ["en", "zh_CN"].map(async (locale) => {
      const file = new URL(`../../_locales/${locale}/messages.json`, import.meta.url);
      return Object.keys(JSON.parse(await readFile(file, "utf8")));
    }),
  );
  assert.deepEqual(chinese, english);
});
