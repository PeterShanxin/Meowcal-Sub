// Plays the real frontend in a browser and records every screen it reaches.
//
//   node scripts/user-tester/record.mjs --scenario zh-anime [--out .local/user-tester/recordings]
//     [--app <checkout>] [--plant <id>] [--budget 250] [--requests <file.json>]
//
// It first does the obvious thing on every screen until the film is translated.
// Then it tries what else those screens offer, nearest to that path first, until
// the budget of actions is used. --requests adds the paths that testers asked for.
// An evening of someone who comes back ends when the films are over and the app is closed.

import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { repositoryRoot, startFrontend } from "../user-flows/native-app.mjs";
import { Desktop } from "./desktop.mjs";
import { withKeyboard, withMouse } from "./evening.mjs";
import { STAND_INS } from "./native-side.mjs";
import { plant } from "./plants.mjs";
import { Recording, byKeyboard, careful, choices, obvious, targetKey } from "./recording.mjs";
import { DRAWN, scenarios, WORDS } from "./scenarios.mjs";
import { firstRunSettings, startingState } from "./starting-state.mjs";

const { values } = parseArgs({
  options: {
    scenario: { type: "string" },
    out: { type: "string", default: ".local/user-tester/recordings" },
    name: { type: "string" },
    app: { type: "string", default: repositoryRoot },
    plant: { type: "string" },
    budget: { type: "string", default: "250" },
    requests: { type: "string" },
  },
});
const scenario = scenarios[values.scenario];
if (!scenario) throw new Error(`Choose a scenario: ${Object.keys(scenarios).join(", ")}.`);
const HANDS = 4;
const isEvening = Boolean(scenario.pc.lastNight);
/** Lines that someone watches after the goal. An evening is over then. */
const LINES_TO_WATCH = isEvening ? 0 : 7;
const LONGEST_WALK = scenario.keyboard ? 200 : isEvening ? 60 : 40;

const app = values.plant
  ? await plant(path.resolve(values.app), values.plant)
  : { root: path.resolve(values.app), remove: async () => {} };
const directory = path.join(path.resolve(values.out), values.name ?? values.scenario);
await mkdir(path.join(directory, "pictures"), { recursive: true });

const frontend = await startFrontend(app.root);
const firstRun = await firstRunSettings(app.root, frontend.defaultSettings);
const { settings, storage } = startingState(firstRun, scenario);
const { version } = JSON.parse(await readFile(path.join(app.root, "package.json"), "utf8"));
const browser = await chromium.launch({ channel: process.env.MEOWCAL_BROWSER_CHANNEL || "msedge" });

const recording = new Recording({
  scenario: values.scenario,
  plant: values.plant,
  version,
  film: { ...scenario.pc.film, lines: undefined },
  firstRun: {
    windowsLanguage: scenario.pc.locale,
    originalLanguage: settings.sourceLanguage,
    translation: settings.targetLanguage,
    findSubtitles: settings.findSubtitles,
    readerChoice: settings.translation.ocr.choice,
  },
  standIns: STAND_INS,
});
/** How far a screen is from the obvious path, in actions. */
const detour = new Map();
const taken = new Set();
let budget = Number(values.budget);

async function look(desktop, away) {
  const screen = await desktop.look();
  if (!recording.screens[screen.id]) {
    recording.add(screen);
    const file = path.join(directory, "pictures", `${screen.id}.webp`);
    await sharp(await desktop.picture())
      .webp({ quality: 76 })
      .toFile(file);
    if (desktop.native.unanswered.length || desktop.errors.length)
      recording.screens[screen.id].broken = [...desktop.native.unanswered, ...desktop.errors];
  }
  detour.set(screen.id, Math.min(away, detour.get(screen.id) ?? Infinity));
  return screen;
}

/** Vite reloads a page when it first sees its modules. Let that happen now. */
async function warmUp() {
  const context = await browser.newContext();
  for (const url of ["index.html", "wizard.html", "selector.html", "overlay.html"]) {
    const page = await context.newPage();
    await page.goto(new URL(url, frontend.origin).href);
    await page.waitForTimeout(1500);
  }
  await context.close();
}

const start = () => Desktop.start({ browser, frontend, settings, storage, scenario, version });

async function step(desktop, from, action, away) {
  taken.add(`${from.id} ${action}`);
  await desktop.act(action);
  const to = await look(desktop, away);
  recording.connect(from.id, action, to.id);
  return to;
}

/** Repeats the way to a screen. Null when the app came out somewhere else. */
async function walkTo(id) {
  const actions = recording.pathTo(id);
  if (!actions) return null;
  const desktop = await start();
  let screen = await desktop.look();
  for (const action of actions) {
    const expected = recording.next(screen.id, action);
    await desktop.act(action);
    screen = await desktop.look();
    if (screen.id !== expected) {
      recording.unstable.push(`${action} led to ${screen.id} and before to ${expected}`);
      await desktop.close();
      return null;
    }
  }
  return desktop;
}

const words = WORDS[scenario.pc.locale];
function press(screen, name) {
  const target = screen.targets.find((candidate) => candidate.name === name && !candidate.disabled);
  return target && `click:${targetKey(target)}`;
}
const hurried = (screen) => obvious(screen, DRAWN);
const settingLanguages = (screen) => careful(screen, DRAWN, scenario.pair);
const skippingTours = (screen) => press(screen, words.skip) ?? settingLanguages(screen);
const withKeys = (screen) => byKeyboard(screen, settingLanguages(screen));
const findingWithKeys = (screen) =>
  byKeyboard(screen, press(screen, words.find) ?? settingLanguages(screen));

const FIRST_RUN_WAYS = {
  hurried,
  careful: settingLanguages,
  skipping: skippingTours,
  ...(scenario.keyboard && { keyboard: withKeys, keyboardFinding: findingWithKeys }),
};
const by = (way) => (screen) => withMouse(screen, words, way);
const EVENING_WAYS = scenario.keyboard
  ? {
      keyboard: (screen) => withKeyboard(screen, words, { mend: "again" }),
      keyboardFinding: (screen) => withKeyboard(screen, words, { mend: "find" }),
    }
  : {
      drawingAgain: by({ begin: "last", mend: "again" }),
      movingTheArea: by({ begin: "last", mend: "move" }),
      addingAnArea: by({ begin: "main", mend: "add" }),
    };

/** Does what `next` says until the goal is reached. Then it watches the film. */
async function carryOn(desktop, screen, next) {
  for (let count = 0; count < LONGEST_WALK && !screen.goal; count += 1)
    screen = await step(desktop, screen, next(screen), 0);
  // The window is in front of the film, so most people put it away first.
  for (let count = 0; count < LINES_TO_WATCH && screen.goal; count += 1) {
    const away = press(screen, words.minimize);
    const act = away && scenario.keyboard ? byKeyboard(screen, away) : away;
    screen = await step(desktop, screen, act ?? "wait", 0);
  }
  return screen.goal;
}

/** Walks the way that a tester asked for. `from` is the screen where they wait. */
async function walk({ from, actions }, next) {
  const desktop = await start();
  try {
    let screen = await look(desktop, actions.length);
    for (const [index, action] of actions.entries())
      screen = await step(desktop, screen, action, actions.length - 1 - index);
    // This walk can pass a screen that differs in something nobody can see.
    recording.connect(from, actions.at(-1), screen.id);
    await carryOn(desktop, screen, next);
  } finally {
    await desktop.close();
  }
}

async function follow(next) {
  const desktop = await start();
  try {
    return await carryOn(desktop, await look(desktop, 0), next);
  } catch (error) {
    recording.unstable.push(`the obvious way: ${error.message.split("\n")[0]}`);
    return false;
  } finally {
    await desktop.close();
  }
}

/** The nearest screen with something left to try. */
function untried() {
  let best = null;
  for (const [id, away] of detour) {
    if (best && best.away <= away) continue;
    const action = left(recording.screens[id])[0];
    if (action) best = { id, away, action };
  }
  return best;
}
const left = (screen) =>
  choices(screen, scenario).filter((action) => !taken.has(`${screen.id} ${action}`));

async function hand() {
  for (let job = untried(); job && budget > 0; job = untried()) {
    taken.add(`${job.id} ${job.action}`);
    const desktop = await walkTo(job.id).catch(() => null);
    if (!desktop) {
      budget -= 1;
      continue;
    }
    try {
      let screen = recording.screens[job.id];
      let away = job.away;
      // Carry on from the new screen instead of walking there again.
      for (let action = job.action; action && budget > 0; [action] = left(screen)) {
        budget -= 1;
        screen = await step(desktop, screen, action, away + 1);
        away = detour.get(screen.id);
        if (away > job.away + 1) break;
      }
    } catch (error) {
      recording.unstable.push(`${job.action}: ${error.message.split("\n")[0]}`);
    } finally {
      await desktop.close();
    }
  }
}

try {
  await warmUp();
  if (values.requests) {
    const usual = scenario.keyboard
      ? [withKeys, findingWithKeys]
      : [settingLanguages, skippingTours];
    const ways = isEvening ? Object.values(EVENING_WAYS).slice(0, 2) : usual;
    const walks = JSON.parse(await readFile(values.requests, "utf8")).flatMap((request) =>
      ways.map((next) => [request, next]),
    );
    const answer = async () => {
      for (
        let [request, next] = walks.shift() ?? [];
        request;
        [request, next] = walks.shift() ?? []
      )
        await walk(request, next).catch((error) =>
          recording.unstable.push(
            `request ${request.actions.at(-1)}: ${error.message.split("\n")[0]}`,
          ),
        );
    };
    await Promise.all(Array.from({ length: HANDS }, answer));
  } else {
    recording.reachesGoal = {};
    for (const [name, way] of Object.entries(isEvening ? EVENING_WAYS : FIRST_RUN_WAYS))
      recording.reachesGoal[name] = await follow(way);
  }
  await Promise.all(Array.from({ length: HANDS }, hand));
} finally {
  await browser.close();
  await frontend.close();
  await app.remove();
}
// An answer to a tester adds to the recording that the other runs still use.
if (values.requests) await recording.saveInto(directory);
else await recording.save(directory);
if (!Object.keys(recording.screens).length) await rm(directory, { recursive: true });
const broken = Object.values(recording.screens).filter((screen) => screen.broken);
console.log(
  `${values.scenario}: ${Object.keys(recording.screens).length} screens, ${Object.keys(recording.edges).length} actions, ${recording.unstable.length} unstable, ${broken.length} broken.`,
);
if (!values.requests)
  console.log(`The obvious way reaches the goal: ${JSON.stringify(recording.reachesGoal)}`);
for (const line of recording.unstable.slice(0, 20)) console.log(`unstable: ${line}`);
for (const { id, broken: reasons } of broken.slice(0, 20))
  console.log(`broken ${id}: ${reasons.join("; ")}`);
