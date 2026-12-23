// A drawing of the warning that Windows shows for the installer, before and
// after More info. The button to press has a ring. It carries Windows' own words,
// not its exact look, and the caption calls it a sketch.

/** `text` escapes the copy and fills in the release version. */
export function renderWarningSketch(sketch, text) {
  const pressed = (label) => `<b>${text(label)}</b>`;
  const windowOf = (middle, buttons) =>
    `<div class="warning-window"><strong>${text(sketch.title)}</strong><span>${text(sketch.body)}</span>` +
    `${middle}<div class="warning-buttons">${buttons}</div></div>`;
  const file = `<span>${text(sketch.app)}<br>${text(sketch.publisher)}</span>`;
  const refuse = `<i>${text(sketch.refuse)}</i>`;
  return (
    `<figure class="warning-sketch"><div role="img" aria-label="${text(sketch.alt)}">\n` +
    `${windowOf(pressed(sketch.more), refuse)}\n` +
    `${windowOf(file, pressed(sketch.run) + refuse)}\n` +
    `</div><figcaption>${text(sketch.caption)}</figcaption></figure>`
  );
}
