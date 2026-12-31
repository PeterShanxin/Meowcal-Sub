import { readFileSync, readdirSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { AppSettings } from "../../src/ui/contracts";
import { mergeSettings } from "../../src/ui/settings-defaults";
import { resolveTheme, savedAppearance } from "../../src/ui/theme";

const folder = new URL("../../src-tauri/tests/fixtures/settings/", import.meta.url);
const releases = readdirSync(folder).filter((name) => name.endsWith(".json"));

/** Home saves the whole object back, so whatever this drops is gone from the file. */
it.each(releases)("Home keeps every setting that %s holds", (name) => {
  const saved = JSON.parse(readFileSync(new URL(name, folder), "utf8")) as AppSettings;
  expect(mergeSettings(saved)).toMatchObject(saved);
});

// Themes came in 0.20.0. Before that every window wore one of the Classic palettes.
it.each(releases.filter((name) => name !== "v0.20.0.json"))("%s keeps its look", (name) => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  const saved = JSON.parse(readFileSync(new URL(name, folder), "utf8")) as AppSettings;
  // The Rust side reads the old name and hands the interface the new one.
  const { foundryLocal } = saved.translation as unknown as { foundryLocal?: never };
  saved.translation.localEngine ??= foundryLocal!;
  const look = (saved.appearance as { theme?: string } | undefined)?.theme ?? "midnight";
  const appearance = savedAppearance(saved);
  expect(appearance).toMatchObject({ family: "classic", origin: "kept", notice: "none" });
  for (const light of [true, false]) expect(resolveTheme(appearance, light)).toBe(look);
});

it("covers the releases since 0.6", () => {
  expect(releases).toContain("v0.6.0.json");
  expect(releases.length).toBeGreaterThan(10);
});
