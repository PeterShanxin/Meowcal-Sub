import { expect, it } from "vitest";
import { autoAreaLimitChoices, normalizeAutoAreaLimit } from "../../src/ui/auto-area-limit";
import { defaultSettings, mergeSettings } from "../../src/ui/settings-defaults";

it("offers 1 to 6 and no limit", () => {
  expect(autoAreaLimitChoices().map(({ value }) => value)).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "0",
  ]);
});

it("keeps zero as no limit and replaces unusable values with two", () => {
  expect(normalizeAutoAreaLimit(0)).toBe(0);
  expect(normalizeAutoAreaLimit(4)).toBe(4);
  for (const bad of [undefined, null, -1, 1.5, "3", Number.NaN]) {
    expect(normalizeAutoAreaLimit(bad)).toBe(2);
  }
});

it("defaults finding to off with two areas, and carries a saved limit", () => {
  expect(defaultSettings.findSubtitles).toBe(false);
  expect(mergeSettings({}).autoAreaLimit).toBe(2);
  expect(mergeSettings({ autoAreaLimit: 0 }).autoAreaLimit).toBe(0);
  expect(mergeSettings({ autoAreaLimit: 5 }).autoAreaLimit).toBe(5);
});
