// The hands and eyes of one simulated user.
//
//   node scripts/user-tester/play.mjs new --persona student --recording <dir> --run <dir>
//   node scripts/user-tester/play.mjs <run dir> look | click <x> <y> | key <name> | …
//
// `new` prints the instructions for the agent that plays the persona. The other
// form is the only thing that agent may use. It shows a picture, hides the text
// that this person would skip, and ends the run when their patience is gone.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { Recording, toAction } from "./recording.mjs";
import { scenarios } from "./scenarios.mjs";
import { ACTIONS, act, begin, focusSpeech, hiddenTexts, minutes, settleStep } from "./visit.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    persona: { type: "string" },
    recording: { type: "string" },
    run: { type: "string" },
    expect: { type: "string", default: "" },
    bad: { type: "string" },
  },
});

const runFile = (run) => path.join(run, "run.json");
const save = (run, visit) => writeFile(runFile(run), JSON.stringify(visit, null, 2));

if (positionals[0] === "new") await create();
else await play(path.resolve(positionals[0]), positionals[1], positionals.slice(2));

async function create() {
  const persona = JSON.parse(
    await readFile(path.join(here, "personas", `${values.persona}.json`), "utf8"),
  );
  const run = path.resolve(values.run);
  if (existsSync(runFile(run))) throw new Error(`${run} already holds a run.`);
  const recording = await Recording.load(values.recording);
  const { pc } = scenarios[persona.scenario];
  const fits =
    recording.firstRun.windowsLanguage === pc.locale &&
    recording.film.language === pc.film.language;
  if (!fits) throw new Error(`${persona.id} needs a recording like ${persona.scenario}.`);
  await mkdir(run, { recursive: true });
  await save(run, begin(persona, recording, path.resolve(values.recording)));
  const lines = [
    persona.who,
    `You speak: ${persona.speaks}.`,
    `What you want: ${persona.goal}`,
    `Your habits: ${persona.habits.join(" ")}`,
    `What you never do: ${persona.never.join(" ")}`,
  ];
  const play = `node ${path.join(here, "play.mjs")} ${run}`;
  const hands = persona.hands ?? Object.keys(ACTIONS);
  const template = await readFile(path.join(here, "prompt.md"), "utf8");
  console.log(
    template
      .replace("{persona}", () => lines.join("\n"))
      .replace("{actions}", () => hands.map((verb) => `- ${ACTIONS[verb]}`).join("\n"))
      .replaceAll("{play}", () => play),
  );
}

async function show(run, visit, recording) {
  const screen = recording.screens[visit.here];
  const hidden = hiddenTexts(visit, screen);
  const number = String(visit.steps.length).padStart(2, "0");
  const file = path.join(run, `${number}.png`);
  const picture = await readFile(path.join(visit.recording, "pictures", `${screen.id}.webp`));
  const covers = await Promise.all(
    hidden.map(async ({ box, number: label }) => {
      const area = {
        left: Math.max(0, box.x - 2),
        top: Math.max(0, box.y - 2),
        width: Math.min(1280 - Math.max(0, box.x - 2), box.width + 4),
        height: Math.min(720 - Math.max(0, box.y - 2), box.height + 4),
      };
      const mark = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${area.width}" height="${area.height}"><rect width="24" height="16" fill="#333a"/><text x="4" y="12" font-size="11" font-family="sans-serif" fill="#fff">${label}</text></svg>`,
      );
      const blurred = await sharp(await sharp(picture).extract(area).blur(5).png().toBuffer())
        .composite([{ input: mark }])
        .png()
        .toBuffer();
      return { input: blurred, left: area.left, top: area.top };
    }),
  );
  await sharp(picture).composite(covers).png().toFile(file);
  console.log(`About ${minutes(visit)} min so far. Picture: ${file}`);
  if (hidden.length)
    console.log(`Longer texts that you skipped: ${hidden.map(({ number: n }) => n).join(", ")}.`);
  const speech = visit.persona.narrator && focusSpeech(screen);
  if (speech) console.log(`Your computer says: ${speech}`);
}

/** What this person did so far, for an agent that takes over a paused test. */
function story(visit) {
  if (!visit.steps.length) return;
  console.log("What you did before:");
  for (const { verb, args, expect } of visit.steps)
    console.log(`- ${verb} ${args.join(" ")}${expect ? ` (you expected: ${expect})` : ""}`);
  for (const { words } of visit.troubles) console.log(`- You were bothered: ${words}`);
}

async function play(run, verb, args) {
  const visit = JSON.parse(await readFile(runFile(run), "utf8"));
  if (visit.ended && verb !== "trouble") {
    console.log("The test is over. Write your last paragraph.");
    return;
  }
  const recording = await Recording.load(visit.recording);
  const screen = recording.screens[visit.here];
  if (verb === "look") {
    story(visit);
    const { request } = visit;
    const action = request?.actions.at(-1);
    // The screen that this test waited for is there now, so the action happens.
    if (request?.did && recording.next(visit.here, action)) {
      delete visit.request;
      const { verb: did, args: how } = request.did;
      console.log(`Then you did: ${did} ${how.join(" ")}`);
      console.log(act(visit, recording, { ...request.did, action }));
      await save(run, visit);
    }
    return visit.ended ? undefined : show(run, visit, recording);
  }
  if (verb === "trouble") {
    if (!["stopped", "slowed", "annoyed"].includes(values.bad))
      throw new Error("Say how bad it was: --bad stopped, slowed or annoyed.");
    visit.troubles.push({
      step: visit.steps.length,
      screen: visit.here,
      words: args[0],
      bad: values.bad,
    });
    await save(run, visit);
    console.log("Noted.");
    return undefined;
  }
  if (verb === "done" || verb === "leave") {
    visit.ended = { how: verb, words: args.join(" ") };
    await save(run, visit);
    console.log("The test is over. Write your last paragraph.");
    return undefined;
  }
  if (!(visit.persona.hands ?? Object.keys(ACTIONS)).includes(verb))
    throw new Error(`You cannot do "${verb}".`);
  if (verb === "read") {
    const text = hiddenTexts(visit, screen).find(({ number }) => String(number) === args[0]);
    if (!text) throw new Error("There is no skipped text with that number.");
    visit.read.push(text.text);
    settleStep(visit, { verb, args, expect: values.expect, to: visit.here, cost: 0 });
    await save(run, visit);
    return show(run, visit, recording);
  }
  const action = toAction(screen, verb, args);
  if (action && !recording.next(visit.here, action)) {
    // Nobody has recorded this yet. `record.mjs --requests` takes these paths.
    visit.request = {
      from: visit.here,
      actions: [...visit.path, action],
      did: { verb, args, expect: values.expect },
    };
    await save(run, visit);
    console.log("The test pauses here. Answer with the one word PAUSED and stop.");
    return undefined;
  }
  delete visit.request;
  console.log(act(visit, recording, { verb, args, expect: values.expect, action }));
  await save(run, visit);
  if (!visit.ended) await show(run, visit, recording);
  return undefined;
}
