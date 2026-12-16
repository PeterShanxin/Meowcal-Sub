import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { defaultSettings, mergeSettings } from "../../src/ui/settings-defaults";

const read = (relativePath) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const configRs = read("../../src-tauri/src/config.rs");
const settingsDefaults = read("../../src/ui/settings-defaults.ts");

const rustDefault = (field) => {
  const match = configRs.match(new RegExp(`${field}:\\s*(\\d+)`));
  return match ? Number(match[1]) : null;
};

const frontendDefault = (field) => {
  const match = settingsDefaults.match(new RegExp(`${field}:\\s*(\\d+),`));
  return match ? Number(match[1]) : null;
};

describe("settings defaults", () => {
  it("does not enable captured-content logging for new or older settings", () => {
    expect(defaultSettings.logging.level).toBe("basic");
    expect(mergeSettings(null).logging.level).toBe("basic");
    expect(mergeSettings({}).logging.level).toBe("basic");
    expect(mergeSettings({ logging: {} }).logging.level).toBe("basic");
    expect(mergeSettings({ logging: { level: "unknown" } }).logging.level).toBe("basic");
  });

  it.each(["off", "basic", "verbose"])("retains an explicit %s choice", (level) => {
    expect(mergeSettings({ logging: { level } }).logging.level).toBe(level);
  });

  // `saveSettings` posts the whole settings object back to Rust, so the
  // frontend's copy of a default overwrites the backend's whenever anything is
  // saved. A capture interval the backend had already lowered to 250ms kept
  // returning to 500ms this way, and there is no UI control to correct it by
  // hand - it added up to half a second of pure detection delay per line.
  it("agrees with the backend on the capture interval", () => {
    const backend = rustDefault("capture_interval_ms");

    expect(backend).not.toBeNull();
    expect(frontendDefault("captureIntervalMs")).toBe(backend);
  });

  // Same failure mode as the capture interval, with a worse result: a frontend
  // default of `true` would post general-text translation back over a viewer's
  // stored `false` the first time anything else was saved.
  it("agrees with the backend that translating all OCR text is off by default", () => {
    expect(configRs).toMatch(/translate_all_ocr_text: false,/);
    expect(settingsDefaults).toMatch(/translateAllOcrText: false,/);
  });

  it("agrees with the backend that keeping names is on and cloud detection is off", () => {
    expect(configRs).toMatch(/keep_names: true,/);
    expect(settingsDefaults).toMatch(/keepNames: true,/);
    expect(settingsDefaults).toMatch(/nameCloud: \{ enabled: false,/);
    expect(
      mergeSettings({ translation: { nameCloud: { enabled: true } } }).translation.nameCloud,
    ).toEqual({ enabled: true, provider: "openai", baseUrl: "", model: "" });
  });

  it("agrees with the backend that PP-OCRv6 is the default OCR engine", () => {
    expect(configRs).toMatch(/engine: meowcal_core::ocr::Engine::PpOcrV6,/);
    expect(settingsDefaults).toMatch(/engine: "ppOcrV6"/);
  });

  it("agrees with the backend that the engine is not forced onto CPU by default", () => {
    expect(configRs).toMatch(/cpu_only: false,/);
    expect(settingsDefaults).toMatch(/cpuOnly: false/);
  });
});
