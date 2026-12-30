import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = (file) =>
  readFileSync(fileURLToPath(new URL(`../../src/styles/${file}`, import.meta.url)), "utf8");
const tokens = ["tokens.css", "sketch-tokens.css", "minimal-tokens.css"].map(css).join("\n");

/** The custom properties a theme's own block sets. */
function theme(name) {
  const block = new RegExp(`\\[data-theme="${name}"\\] \\{([^}]*)\\}`).exec(tokens)[1];
  const values = Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]),
  );
  for (const [key, value] of Object.entries(values)) {
    const other = /^var\(--([\w-]+)\)$/.exec(value);
    if (other) values[key] = values[other[1]];
  }
  return values;
}

function parse(color) {
  if (color.startsWith("#"))
    return { rgb: [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)), alpha: 1 };
  const [r, g, b, alpha = 1] = color.match(/[\d.]+/g).map(Number);
  return { rgb: [r, g, b], alpha };
}

const luminance = (rgb) =>
  rgb
    .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** An edge painted over the control's own fill, against the ground beside it. */
function contrast(ground, ...layers) {
  const under = parse(ground).rgb;
  const over = layers
    .map(parse)
    .reduce(
      (below, { rgb, alpha }) => rgb.map((v, i) => v * alpha + below[i] * (1 - alpha)),
      under,
    );
  const [low, high] = [luminance(over), luminance(under)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

describe("theme contrast", () => {
  const grounds = ["bg", "surface", "surface-2", "surface-menu", "dialog-bg"];
  // Sketch wears the shared island, so it has no ground of its own for one.
  const groundsOf = (name) => (name.startsWith("sketch") ? grounds : [...grounds, "island-bg"]);

  const clear = "rgba(0, 0, 0, 0)";

  // WCAG 1.4.11. The selector's controls and any new one take these same tokens.
  const names = [...tokens.matchAll(/\[data-theme="([\w-]+)"\] \{/g)].map(([, name]) => name);

  it("covers every palette", () => expect(names).toHaveLength(8));

  it.each(names)("%s draws control edges at 3:1 or more on every ground", (name) => {
    const values = theme(name);
    for (const ground of groundsOf(name)) {
      for (const fill of ["clear", "well", "surface-raised"])
        expect(
          contrast(values[ground], values[fill] ?? clear, values["line-control"]),
          `line-control over ${fill} on ${ground}`,
        ).toBeGreaterThan(3);
      expect(
        contrast(values[ground], values["thumb-ring"]),
        `thumb-ring on ${ground}`,
      ).toBeGreaterThan(3);
    }
  });

  // WCAG 1.4.3. Text and the words on a filled button.
  it.each(names)("%s writes text at 4.5:1 or more on every ground", (name) => {
    const values = theme(name);
    for (const ground of groundsOf(name))
      for (const text of ["text-1", "text-2"])
        expect(contrast(values[ground], values[text]), `${text} on ${ground}`).toBeGreaterThan(4.5);
    expect(contrast(values["primary-fill"], values["primary-ink"])).toBeGreaterThan(4.5);
  });

  // Some of these only show with a session, a capture or an update under way, so
  // the browser check of the painted edges can't reach them all.
  it.each([
    ["controls.css", ".secondary-button", "line-control"],
    ["controls.css", ".select", "line-control"],
    ["controls.css", ".slider::-webkit-slider-thumb", "thumb-ring"],
    ["feedback.css", ".feedback-title", "line-control"],
    ["feedback-composer.css", ".feedback-dialog .feedback-editor", "line-control"],
    ["feedback-composer.css", ".feedback-pane-switch", "line-control"],
    ["ink-choices.css", ".ink-sample", "line-control"],
    ["lists.css", ".shortcut-input", "line-control"],
    ["name-cloud.css", ".text-input", "line-control"],
    ["overlay-island.css", ".island-home", "line-control"],
    ["overlay-island.css", ".island-action", "line-control"],
    ["overlay-settings.css", ".style-plates", "line-control"],
    ["selector.css", ".subtitle-space", "line-control"],
    ["selector.css", ".subtitle-space-switch", "line-control"],
    ["theme-picker.css", ".theme-swatch", "line-control"],
  ])("%s draws %s with --%s", (file, selector, token) => {
    const rules = [...css(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) =>
      head
        .replace(/\/\*[^]*?\*\//g, "")
        .split(",")
        .some((one) => one.trim() === selector),
    );
    const edges = rules.flatMap(
      ([, , body]) => body.match(/(?:border|box-shadow):[^;]*var\(--[^;]*/g) ?? [],
    );
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) expect(edge).toContain(`var(--${token})`);
  });
});
