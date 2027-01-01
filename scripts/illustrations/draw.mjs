// Draws the Sketch theme's pictures into src/assets/sketch, and its icons into
// src/ui/icons-sketch.ts.
//
//   node scripts/illustrations/draw.mjs [folder]
//
// Each drawing is a list of pencil strokes; pencil.mjs gives them their rough
// edge. The same input always gives the same file, so a change to one drawing
// changes that file alone. Colours are classes that src/styles/art.css fills.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drawings as greetings } from "./drawings-greetings.mjs";
import { drawings as moments } from "./drawings-moments.mjs";
import { marks } from "./drawings-marks.mjs";
import { setup } from "./drawings-setup.mjs";
import { iconModule } from "./icons.mjs";
import { Sketch } from "./pencil.mjs";

const folder =
  process.argv[2] ?? fileURLToPath(new URL("../../src/assets/sketch/", import.meta.url));
await mkdir(folder, { recursive: true });
const boxed = (drawings) =>
  Object.fromEntries(
    Object.entries(drawings).map(([name, draw]) => [name, [[0, 0, 400, 320], draw]]),
  );
const all = { ...boxed({ ...greetings, ...moments }), ...marks, ...setup };
for (const [name, [box, draw]] of Object.entries(all)) {
  const seed = [...name].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7);
  const sketch = new Sketch(seed);
  draw(sketch);
  await writeFile(path.join(folder, `${name}.svg`), `${sketch.svg(box)}\n`);
}
if (!process.argv[2])
  await writeFile(new URL("../../src/ui/icons-sketch.ts", import.meta.url), iconModule());
