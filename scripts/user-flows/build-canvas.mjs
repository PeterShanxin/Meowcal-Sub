// Builds the canvas page of a flow from its data and its captured screens.
//
//   node scripts/user-flows/build-canvas.mjs [--flow first-run]
//     [--shots .local/user-flows/shots] [--out .local/user-flows/canvas]
//     [--before <shots>] [--findings <file.json>] [--pack]
//
// --before    an earlier capture. Screens that differ get a before and after view.
// --findings  improvements to show: [{ impact, nodes, title, detail }], best first.
//
// --pack      puts the pictures in a few scripts, for a host that limits the
//             number of files.
//
// Open index.html in the output folder. The page needs no server.

import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { flowProblems, mainPath } from "./flow.mjs";
import { layoutFlow } from "./layout.mjs";

const { values } = parseArgs({
  options: {
    flow: { type: "string", default: "first-run" },
    shots: { type: "string", default: ".local/user-flows/shots" },
    out: { type: "string", default: ".local/user-flows/canvas" },
    before: { type: "string" },
    findings: { type: "string" },
    pack: { type: "boolean", default: false },
  },
});
const root = fileURLToPath(new URL("../../", import.meta.url));
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const text = (file) => readFile(new URL(`./canvas/${file}`, import.meta.url), "utf8");

const flow = await json(path.join(root, "docs/user-flows", `${values.flow}.json`));
const problems = flowProblems(flow);
if (problems.length) throw new Error(problems.join("\n"));
const { shots } = await json(path.join(values.shots, "manifest.json"));
const findings = values.findings ? await json(values.findings) : [];
for (const finding of findings)
  for (const id of finding.nodes)
    if (!flow.nodes.some((node) => node.id === id))
      throw new Error(`The finding "${finding.title.en}" names an unknown node: ${id}.`);

const images = path.join(values.out, "images");
await rm(images, { recursive: true, force: true });
await mkdir(images, { recursive: true });
for (const language of ["zh", "en"])
  await cp(path.join(values.shots, language), path.join(images, language), { recursive: true });

const PIXEL_CHANGE = 24;
const CHANGED_SHARE = 0.0008;

/** Whether two pictures differ by more than antialiasing. */
async function differs(first, second) {
  const [a, b] = await Promise.all(
    [first, second].map((file) =>
      sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    ),
  );
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) return true;
  let count = 0;
  for (let index = 0; index < a.data.length; index += 3)
    if (
      Math.abs(a.data[index] - b.data[index]) > PIXEL_CHANGE ||
      Math.abs(a.data[index + 1] - b.data[index + 1]) > PIXEL_CHANGE ||
      Math.abs(a.data[index + 2] - b.data[index + 2]) > PIXEL_CHANGE
    )
      count += 1;
  return count > (a.data.length / 3) * CHANGED_SHARE;
}

// The languages that have an earlier picture, for each screen that changed.
const changed = {};
if (values.before) {
  const earlier = (await json(path.join(values.before, "manifest.json"))).shots;
  for (const id of Object.keys(shots)) {
    const languages = Object.keys(shots[id]).filter((language) => earlier[id]?.[language]);
    const files = languages.map((language) => path.join(language, `${id}.webp`));
    const results = await Promise.all(
      files.map((file) => differs(path.join(values.before, file), path.join(values.shots, file))),
    );
    if (!results.some(Boolean)) continue;
    changed[id] = languages;
    for (const file of files) {
      const target = path.join(images, "before", file);
      await mkdir(path.dirname(target), { recursive: true });
      await cp(path.join(values.before, file), target);
    }
  }
}

const packs = path.join(values.out, "pictures");
await rm(packs, { recursive: true, force: true });

/** Moves the pictures of one folder into two scripts: the small and the full ones. */
async function pack(folder, name) {
  const groups = { [`${name}-small`]: {}, [name]: {} };
  for (const file of await readdir(folder)) {
    const picture = `data:image/webp;base64,${await readFile(path.join(folder, file), "base64")}`;
    const small = file.endsWith(".small.webp");
    groups[small ? `${name}-small` : name][file.split(".")[0]] = picture;
  }
  for (const [group, pictures] of Object.entries(groups))
    await writeFile(
      path.join(packs, `${group}.js`),
      `window.addPictures(${JSON.stringify(group)}, ${JSON.stringify(pictures)});\n`,
    );
}
if (values.pack) {
  await mkdir(packs, { recursive: true });
  for (const language of ["zh", "en"]) {
    await pack(path.join(images, language), language);
    if (Object.values(changed).some((languages) => languages.includes(language)))
      await pack(path.join(images, "before", language), `before-${language}`);
  }
  await rm(images, { recursive: true });
}

const ratios = Object.fromEntries(
  Object.entries(shots).map(([id, { zh, en }]) => [id, (zh ?? en).width / (zh ?? en).height]),
);
const data = {
  flow,
  path: mainPath(flow),
  layout: layoutFlow(flow, ratios),
  shots,
  findings,
  changed,
  packed: values.pack,
};
const [template, styles, script] = await Promise.all(
  ["index.html", "canvas.css", "canvas.js"].map(text),
);
const page = template
  .replace("<!--title-->", () => `妙影${flow.title.zh}`)
  .replace("<!--search-->", () => `Meowcal Sub user flow. ${flow.title.en}: ${flow.description.en}`)
  .replace("/*--style--*/", () => styles)
  .replace("/*--data--*/", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
  .replace("/*--script--*/", () => script);
await writeFile(path.join(values.out, "index.html"), page);
console.log(
  `Built ${path.join(values.out, "index.html")}: ${Object.keys(shots).length} pictures, ${Object.keys(changed).length} changed.`,
);
