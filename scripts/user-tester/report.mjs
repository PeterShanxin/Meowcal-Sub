// Turns runs into a report.
//
//   node scripts/user-tester/report.mjs collect <run dir> [<run dir> …] --out <dir>
//   node scripts/user-tester/report.mjs write --out <dir>
//
// `collect` lists every trouble that the testers wrote down, in troubles.json.
// An agent groups them into findings.json by the rules in docs/user-testing/README.md.
// `write` checks that file, counts who met each finding, and writes report.md.

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { findingProblems, summarize } from "./findings.mjs";
import { Recording } from "./recording.mjs";
import { minutes } from "./visit.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" } },
});
const [command, ...directories] = positionals;
const out = path.resolve(values.out);
const json = async (file) => JSON.parse(await readFile(path.join(out, file), "utf8"));
const store = (file, data) =>
  writeFile(
    path.join(out, file),
    typeof data === "string" ? data : `${JSON.stringify(data, null, 2)}\n`,
  );
await mkdir(path.join(out, "pictures"), { recursive: true });

if (command === "collect") await collect();
else if (command === "write") await write();
else throw new Error("Choose collect or write.");

async function collect() {
  const runs = [];
  const troubles = [];
  for (const directory of directories) {
    const visit = JSON.parse(await readFile(path.join(directory, "run.json"), "utf8"));
    const recording = await Recording.load(visit.recording);
    const id = path.basename(path.resolve(directory));
    const screen = recording.screens[visit.here];
    runs.push({
      id,
      persona: visit.persona.id,
      minutes: minutes(visit),
      steps: visit.steps.length,
      ended: visit.ended,
      translated: screen.goal,
      lastPlace: screen.place,
      places: visit.places,
      firstRun: recording.firstRun,
      version: recording.version,
    });
    for (const [index, trouble] of visit.troubles.entries()) {
      const at = recording.screens[trouble.screen];
      const picture = `${id}-${index + 1}.webp`;
      await copyFile(
        path.join(visit.recording, "pictures", `${trouble.screen}.webp`),
        path.join(out, "pictures", picture),
      );
      troubles.push({
        id: `${id}-${index + 1}`,
        run: id,
        persona: visit.persona.id,
        words: trouble.words,
        bad: trouble.bad,
        step: trouble.step,
        expected: visit.steps[trouble.step - 1]?.expect ?? "",
        place: at.place,
        picture,
        ...(at.broken && { broken: at.broken }),
      });
    }
  }
  const [first] = directories;
  const { recording } = JSON.parse(await readFile(path.join(first, "run.json"), "utf8"));
  await store("runs.json", { standIns: (await Recording.load(recording)).standIns, runs });
  await store("troubles.json", troubles);
  console.log(`${runs.length} runs, ${troubles.length} troubles.`);
}

async function write() {
  const { runs, standIns } = await json("runs.json");
  const troubles = await json("troubles.json");
  const findings = await json("findings.json");
  const problems = findingProblems(findings, troubles, standIns);
  if (problems.length) throw new Error(problems.join("\n"));
  const report = summarize(findings, troubles, runs);
  for (const { picture } of report)
    await sharp(path.join(out, "pictures", picture))
      .resize({ width: 960 })
      .png()
      .toFile(path.join(out, "pictures", picture.replace(".webp", ".png")));
  await store("report.md", markdown(report, runs, standIns));
  console.log(`${report.length} findings in ${path.join(out, "report.md")}`);
}

function markdown(findings, runs, standIns) {
  const [{ version }] = runs;
  const ends = { done: "got there", leave: "left", patience: "gave up" };
  return [
    `# What simulated users ran into, version ${version}`,
    "",
    ...findings.flatMap((finding, index) => [
      `## ${index + 1}. ${finding.title}`,
      "",
      `**${finding.severity}** · ${finding.met} of ${finding.reached} runs that reached this place · ${finding.personas.join(", ")}`,
      "",
      finding.what,
      "",
      ...finding.quotes.map(({ persona, words }) => `> ${words} (${persona})`),
      "",
      `![${finding.title}](pictures/${finding.picture.replace(".webp", ".png")})`,
      "",
      ...(finding.standIns ?? []).map((key) => `Depends on a stand-in: ${standIns[key]}\n`),
      ...(finding.checked ? [`Checked: ${finding.checked}`, ""] : []),
    ]),
    "## Runs",
    "",
    "| Run | Person | End | Minutes, estimated | Saw a translated line | Last words |",
    "| --- | --- | --- | --- | --- | --- |",
    ...runs.map(
      (run) =>
        `| ${run.id} | ${run.persona} | ${ends[run.ended?.how] ?? "not finished"} | ${run.minutes} | ${run.translated ? "yes" : "no"} | ${(run.ended?.words ?? "").replaceAll("|", "/")} |`,
    ),
    "",
    "## What was not real",
    "",
    ...Object.values(standIns).map((text) => `- ${text}`),
    "",
  ].join("\n");
}
