import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import type { AppSettings } from "../../src/ui/contracts";
import { mergeSettings } from "../../src/ui/settings-defaults";

const folder = new URL("../../src-tauri/tests/fixtures/settings/", import.meta.url);
const releases = readdirSync(folder).filter((name) => name.endsWith(".json"));

/** Home saves the whole object back, so whatever this drops is gone from the file. */
it.each(releases)("Home keeps every setting that %s holds", (name) => {
  const saved = JSON.parse(readFileSync(new URL(name, folder), "utf8")) as AppSettings;
  expect(mergeSettings(saved)).toMatchObject(saved);
});

it("covers the releases since 0.6", () => {
  expect(releases).toContain("v0.6.0.json");
  expect(releases.length).toBeGreaterThan(10);
});
