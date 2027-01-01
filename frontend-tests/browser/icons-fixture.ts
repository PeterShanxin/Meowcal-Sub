import { render, html } from "lit";
import { icon } from "../../src/ui/icons";
import { minimalGlyphs } from "../../src/ui/icons-minimal";
import { sketchGlyphs } from "../../src/ui/icons-sketch";
import type { IconName, InlineIconName } from "../../src/ui/contracts";

export function gallery(family: string, theme: string) {
  const names = (Object.keys(minimalGlyphs) as InlineIconName[]).filter(
    (name) => !["add-area", "split-plate", "merge-plate", "reset-plate", "exit"].includes(name),
  );
  document.documentElement.dataset.family = family;
  document.documentElement.dataset.theme = theme;
  const sheet = document.createElement("div");
  sheet.style.cssText =
    "position:fixed;inset:0;background:var(--surface);color:var(--text-1);z-index:9999;padding:20px;overflow:auto;font:13px sans-serif";
  document.body.append(sheet);
  render(
    html`<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px">
      ${names.map(
        (name) =>
          html`<div style="display:flex;gap:6px;align-items:center">
            <span style="width:100px">${name}</span>
            ${[14, 16, 19].map((size) => html`<button class="icon-button" aria-label=${name} ?disabled=${size === 14} style="padding:3px;width:auto;height:auto"><span style="display:flex;--size:${size}px">${icon(name as IconName, "sample-glyph")}</span></button>`)}
          </div>`,
      )}
    </div>`,
    sheet,
  );
  const style = document.createElement("style");
  style.textContent = ".sample-glyph{width:var(--size);height:var(--size)}";
  sheet.append(style);
  const expected = `glyph-${family}`;
  const invalid = [...sheet.querySelectorAll(".sample-glyph")].filter((el) => {
    const visible = [...el.children].filter((g) => getComputedStyle(g).display !== "none");
    return (
      visible.length !== 1 ||
      !visible[0].classList.contains(expected) ||
      !visible[0].firstElementChild
    );
  });
  return {
    count: names.length,
    sketch: names.every((name) => !!sketchGlyphs[name]),
    invalid: invalid.length,
  };
}
