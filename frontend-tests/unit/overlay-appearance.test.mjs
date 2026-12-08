import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  DEFAULT_APPEARANCE,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  clampFontSize,
  clampPlateOpacity,
  hydrateAppearance,
  patchAppearance,
} = require("../../src/scripts/overlay-appearance.js");

describe("overlay text size range", () => {
  // A 12px subtitle was confirmed unreadable on a real screen (#75).
  it("raises a size below the floor and caps one above the range", () => {
    expect(FONT_SIZE_MIN).toBe(20);
    expect(clampFontSize(12)).toBe(20);
    expect(clampFontSize(90)).toBe(FONT_SIZE_MAX);
    expect(clampFontSize(27.6)).toBe(28);
  });

  it("falls back to the default for a size that is not a number", () => {
    expect(clampFontSize(Number.NaN)).toBe(DEFAULT_APPEARANCE.fontSize);
    expect(clampFontSize("large")).toBe(DEFAULT_APPEARANCE.fontSize);
  });

  it("applies the floor to stored settings and to live updates alike", () => {
    expect(hydrateAppearance({ fontSize: 12 }).fontSize).toBe(20);
    expect(patchAppearance(hydrateAppearance({}), { fontSize: 14 })).toMatchObject({
      applied: ["fontSize"],
      next: { fontSize: 20 },
    });
  });
});

describe("overlay appearance hydration", () => {
  it("supplies every default when settings carry nothing", () => {
    expect(hydrateAppearance({})).toEqual(DEFAULT_APPEARANCE);
    expect(hydrateAppearance(undefined)).toEqual(DEFAULT_APPEARANCE);
    expect(hydrateAppearance(null)).toEqual(DEFAULT_APPEARANCE);
  });

  it("takes stored values over defaults", () => {
    expect(
      hydrateAppearance({
        fontSize: 32,
        fontFamily: "Cascadia Code",
        textColor: "#00FF00",
        lightBackground: true,
        plateOpacity: 40,
        showDiagnostics: true,
      }),
    ).toEqual({
      fontSize: 32,
      fontFamily: "Cascadia Code",
      textColor: "#00FF00",
      lightBackground: true,
      plateOpacity: 40,
      showDiagnostics: true,
    });
  });

  it("keeps a fully transparent plate and caps opacity at full", () => {
    expect(hydrateAppearance({ plateOpacity: 0 }).plateOpacity).toBe(0);
    expect(hydrateAppearance({ plateOpacity: 250 }).plateOpacity).toBe(100);
    expect(clampPlateOpacity(Number.NaN)).toBe(DEFAULT_APPEARANCE.plateOpacity);
    expect(clampPlateOpacity(-5)).toBe(0);
    expect(clampPlateOpacity(41.6)).toBe(42);
  });

  it("treats a falsy stored size or colour as absent", () => {
    // A zero font size or empty colour is a corrupt setting, not a request for
    // an invisible subtitle.
    expect(hydrateAppearance({ fontSize: 0, textColor: "" })).toEqual(DEFAULT_APPEARANCE);
  });

  it("keeps the toggles strictly boolean so a stray truthy value cannot turn them on", () => {
    expect(hydrateAppearance({ lightBackground: "yes", showDiagnostics: 1 })).toMatchObject({
      lightBackground: false,
      showDiagnostics: false,
    });
  });

  it("does not expose the shared default object for mutation", () => {
    const hydrated = hydrateAppearance({});
    hydrated.fontSize = 99;

    expect(DEFAULT_APPEARANCE.fontSize).toBe(28);
  });
});

describe("overlay appearance patching", () => {
  const current = Object.freeze({
    fontSize: 24,
    fontFamily: "Segoe UI",
    textColor: "#FFFFFF",
    lightBackground: false,
    plateOpacity: 78,
    showDiagnostics: false,
  });

  it("keeps every field and applies nothing for an empty payload", () => {
    expect(patchAppearance(current, {})).toEqual({ applied: [], next: { ...current } });
    expect(patchAppearance(current, undefined)).toEqual({ applied: [], next: { ...current } });
  });

  it("takes only the fields the payload carries", () => {
    expect(patchAppearance(current, { fontSize: 30 })).toEqual({
      applied: ["fontSize"],
      next: { ...current, fontSize: 30 },
    });
  });

  it("ignores fields carrying the wrong type", () => {
    expect(
      patchAppearance(current, {
        fontSize: "30",
        fontFamily: 12,
        lightBackground: "true",
        plateOpacity: "50",
        showDiagnostics: null,
      }),
    ).toEqual({ applied: [], next: { ...current } });
  });

  it("accepts a boolean turning a toggle off", () => {
    const on = { ...current, lightBackground: true, showDiagnostics: true };

    expect(patchAppearance(on, { lightBackground: false, showDiagnostics: false })).toEqual({
      applied: ["lightBackground", "showDiagnostics"],
      next: { ...current },
    });
  });

  it("clamps a live opacity change", () => {
    expect(patchAppearance(current, { plateOpacity: 140 })).toEqual({
      applied: ["plateOpacity"],
      next: { ...current, plateOpacity: 100 },
    });
  });

  it("does not mutate the current appearance", () => {
    patchAppearance(current, { fontSize: 40, showDiagnostics: true });

    expect(current.fontSize).toBe(24);
    expect(current.showDiagnostics).toBe(false);
  });
});
