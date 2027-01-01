import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { SETUP_DONE_KEY } from "../../src/ui/setup-plan";
import { TOUR_KEYS, TRANSLATED_KEY } from "../../src/ui/feature-tour-state";
import { SubtitleAreas } from "../../scripts/user-tester/areas.mjs";
import { withKeyboard, withMouse } from "../../scripts/user-tester/evening.mjs";
import { findingProblems, summarize } from "../../scripts/user-tester/findings.mjs";
import { FIXED_ANSWERS, NativeSide, STAND_INS } from "../../scripts/user-tester/native-side.mjs";
import { instructions, loadPersona } from "../../scripts/user-tester/persona.mjs";
import { edit, plant } from "../../scripts/user-tester/plants.mjs";
import {
  byKeyboard,
  careful,
  choices,
  frameToLine,
  gripAt,
  obvious,
  Recording,
  targetKey,
  toAction,
} from "../../scripts/user-tester/recording.mjs";
import {
  boxAround,
  covers,
  DRAWN,
  lineBox,
  reached,
  scenarios,
  WORDS,
} from "../../scripts/user-tester/scenarios.mjs";
import {
  firstRunValues,
  startingState,
  USED_BEFORE,
} from "../../scripts/user-tester/starting-state.mjs";
import {
  act,
  begin,
  focusSpeech,
  hiddenTexts,
  minutes,
  onScreen,
  weight,
} from "../../scripts/user-tester/visit.mjs";

const root = new URL("../../", import.meta.url);
const source = (file) => readFileSync(new URL(file, root), "utf8");
const rust = () => [source("src-tauri/src/config.rs"), source("src-tauri/src/config_store.rs")];

const FIND = { mend: "find" };
const AGAIN = { mend: "again" };
const target = (name, extra = {}) => ({
  window: "main",
  role: "button",
  name,
  nth: 0,
  at: { x: 50, y: 50 },
  box: { x: 20, y: 40, width: 60, height: 20 },
  disabled: false,
  ...extra,
});
const screen = (id, extra = {}) => ({
  id,
  place: id,
  targets: [],
  texts: [],
  popup: false,
  canScroll: { up: false, down: false },
  waiting: false,
  selecting: false,
  goal: false,
  ...extra,
});

describe("the starting state", () => {
  it("comes from the app's own first run", () => {
    const [config, store] = rust();
    const values = firstRunValues(config, store);
    expect(values.sourceLanguage).not.toBe(values.targetLanguage);
    expect(values.readerChoice).toBe("default");
    expect(values.findSubtitles).toBe(false);
  });
  it("fails when the source moved, instead of guessing", () => {
    const [config, store] = rust();
    expect(() => firstRunValues(config.replaceAll("source_language:", "from:"), store)).toThrow(
      /source_language/,
    );
  });
  it("of an evening is a PC where setup and both tours are over", () => {
    for (const key of [TRANSLATED_KEY, ...Object.values(TOUR_KEYS)])
      expect(USED_BEFORE[key]).toBe("1");
    expect(USED_BEFORE[SETUP_DONE_KEY]).toBe("true");
    const firstRun = { sourceLanguage: "en-US", translation: { localEngine: {} } };
    expect(startingState(firstRun, scenarios["zh-anime"])).toEqual({
      settings: firstRun,
      storage: {},
    });
    const { settings } = startingState(firstRun, scenarios["zh-evening"]);
    expect(settings).toMatchObject({ sourceLanguage: "ja-JP", targetLanguage: "zh-CN" });
    expect(firstRun.translation.localEngine).toEqual({});
  });
});

describe("personas and scenarios", () => {
  it("belong together", async () => {
    for (const file of readdirSync(new URL("scripts/user-tester/personas/", root))) {
      const persona = await loadPersona(file.replace(".json", ""));
      expect(`${persona.id}.json`).toBe(file);
      expect(scenarios).toHaveProperty(persona.scenario);
      expect(["glance", "skim", "everything"]).toContain(persona.reads);
      expect(persona.patience).toBeGreaterThan(2);
    }
  });
  it("tell a tester about the evening or the first run, and nothing about the app", async () => {
    const student = await instructions(await loadPersona("student"), "PLAY");
    expect(student).toContain(
      "You have just installed an app called Meowcal Sub (妙影) and started it for the first time. The film is already playing behind it. You know nothing else about the app. You are not testing it",
    );
    const evening = await instructions(await loadPersona("in-a-hurry"), "PLAY");
    expect(evening).toContain("You have just opened it again.");
    expect(evening).not.toMatch(/first time|\{\w+\}|shortcut/);
  });
  it("lets a persona have the traits of another one", async () => {
    const [day, evening] = [
      await loadPersona("keyboard-only"),
      await loadPersona("keyboard-evening"),
    ];
    expect(evening).toMatchObject({ who: day.who, hands: day.hands, narrator: true });
    expect(evening.goal).not.toBe(day.goal);
  });
  it("reach the goal of an evening only with both films seen and the app put away", () => {
    const end = { seen: [1, 1], session: null, windowOpen: false };
    const evening = scenarios["zh-evening"];
    expect(reached(evening, end)).toBe(true);
    expect(reached(evening, { ...end, seen: [2, 0] })).toBe(false);
    expect(reached(evening, { ...end, session: {} })).toBe(false);
    expect(reached(evening, { ...end, windowOpen: true })).toBe(false);
    expect(reached(scenarios["zh-anime"], { seen: [1], session: {}, windowOpen: true })).toBe(true);
  });
});

describe("a planted problem", () => {
  it("goes into a copy that is deleted afterwards", async () => {
    const copy = await plant(fileURLToPath(root), "no-selector-hint");
    const css = "src/styles/selector.css";
    expect(readFileSync(path.join(copy.root, css), "utf8")).toContain("display: none !important");
    expect(source(css)).not.toContain("display: none !important");
    await copy.remove();
    await expect(stat(copy.root)).rejects.toThrow();
  }, 30_000);
  it("fails when the source moved, instead of planting nothing", () => {
    expect(edit("a b a", "a", "$&", "all")).toBe("$& b $&");
    expect(() => edit("a b", "c", "")).toThrow(/no longer fits/);
  });
});

describe("a recording", () => {
  const record = () => {
    const recording = new Recording({});
    for (const id of ["a", "b", "c"]) recording.add(screen(id));
    recording.connect("a", "click:main|button|Go on|0", "b");
    recording.connect("b", "wait", "c");
    recording.connect("a", "key:Escape", "a");
    return recording;
  };
  it("finds the shortest way to a screen", () => {
    expect(record().pathTo("c")).toEqual(["click:main|button|Go on|0", "wait"]);
    expect(record().pathTo("a")).toEqual([]);
    expect(record().pathTo("nowhere")).toBeNull();
  });
  it("merges only with a recording of the same start", () => {
    const first = record();
    const second = record();
    second.add(screen("d"));
    second.connect("c", "wait", "d");
    first.merge(second);
    expect(first.pathTo("d")).toHaveLength(3);
    expect(() => first.merge(new Recording({ start: "z" }))).toThrow(/different screens/);
  });
  it("adds to the recording that other testers still use", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "user-tester-"));
    await record().saveInto(directory);
    const answer = new Recording({ start: "a" });
    answer.add(screen("d"));
    answer.connect("c", "wait", "d");
    await answer.saveInto(directory);
    expect((await Recording.load(directory)).pathTo("d")).toHaveLength(3);
    await rm(directory, { recursive: true });
  });
  it("turns a click into the control under it", () => {
    const small = target("Small", { box: { x: 30, y: 45, width: 10, height: 10 } });
    const page = screen("a", {
      targets: [target("Big"), small, target("Off", { disabled: true })],
    });
    expect(toAction(page, "click", ["35", "50"])).toBe(`click:${targetKey(small)}`);
    expect(toAction(page, "click", ["400", "400"])).toBeNull();
    const exit = target("Exit", { box: { x: 402, y: 248, width: 32, height: 32 } });
    const remove = target("Remove", { box: { x: 406, y: 267, width: 24, height: 24 } });
    const both = { ...page, targets: [exit, remove] };
    expect(toAction(both, "click", ["418", "264"])).toBe(`click:${targetKey(exit)}`);
    expect(toAction(both, "click", ["418", "287"])).toBe(`click:${targetKey(remove)}`);
    expect(toAction({ ...page, popup: true }, "click", ["401", "399"])).toBe("at:400,400");
    expect(toAction(page, "scroll", ["down"])).toBeNull();
    expect(() => toAction(page, "shout", [])).toThrow(/shout/);
  });
  it("knows what someone in a hurry does", () => {
    const box = target("I accept", { window: "wizard", role: "checkbox", checked: false });
    const main = target("Install", { window: "wizard", main: true });
    const install = screen("a", { targets: [box, { ...main, disabled: true }] });
    expect(obvious(install, [])).toBe(`click:${targetKey(box)}`);
    const waits = screen("a", { targets: [box, { ...main, unavailable: true }] });
    expect(obvious(waits, [])).toBe(`click:${targetKey(box)}`);
    expect(toAction(waits, "click", ["50", "50"])).not.toBeNull();
    expect(obvious(screen("b", { targets: [main] }), [])).toBe(`click:${targetKey(main)}`);
    expect(obvious(screen("c", { targets: [main], waiting: true }), [])).toBe("wait");
    expect(obvious(screen("d", { selecting: true }), [1, 2, 3, 4])).toBe("drag:1,2,3,4");
  });
  it("knows what someone who sets the languages does", () => {
    const pair = [["From", "Japanese"]];
    const from = target("From English");
    const next = target("Continue", { main: true });
    const page = screen("a", { targets: [from, next] });
    expect(careful(page, [], pair)).toBe(`click:${targetKey(from)}`);
    const japanese = target("Japanese", { role: "option" });
    const list = screen("b", { targets: [from, target("Dutch", { role: "option" })] });
    expect(careful(list, [], pair)).toBe("type:Japanese");
    list.targets.push(japanese);
    expect(careful(list, [], pair)).toBe(`click:${targetKey(japanese)}`);
    const right = screen("c", { targets: [target("From Japanese"), next] });
    expect(careful(right, [], pair)).toBe(`click:${targetKey(next)}`);
  });
  it("takes a box that is good enough for the recorded one", () => {
    const selector = screen("a", { selecting: true });
    expect(toAction(selector, "drag", ["370", "612", "910", "655"])).toBe(
      `drag:${DRAWN.join(",")}`,
    );
    expect(toAction(selector, "drag", ["12", "18", "300", "655"])).toBe("drag:10,20,300,660");
  });
  it("measures a box against the line that is on the film now", () => {
    const next = lineBox(scenarios["zh-evening"].pc.nextFilm);
    const [x1, y1, x2, y2] = boxAround(next);
    const selector = screen("a", { selecting: true, line: next });
    const draw = (...points) => toAction(selector, "drag", points.map(String));
    expect(draw(x1 + 4, y1 + 5, x2 - 9, y2 + 3)).toBe(`drag:${boxAround(next).join(",")}`);
    // Through the middle of the line is not around it.
    expect(draw(x1, y1 + 24, x2, y2)).not.toBe(`drag:${boxAround(next).join(",")}`);
    // Nor is a box that cuts off the first or the last words.
    expect(draw(x1 + 120, y1, x2, y2)).not.toBe(`drag:${boxAround(next).join(",")}`);
    expect(draw(x1, y1, x2 - 120, y2)).not.toBe(`drag:${boxAround(next).join(",")}`);
    expect(covers(scenarios["zh-evening"].pc.lastNight.area, next)).toBe(false);
  });
  it("moves a frame inside its outline and resizes it on the outline", () => {
    const line = lineBox(scenarios["zh-evening"].pc.nextFilm);
    const frame = { kind: "frame", box: { x: 340, y: 600, width: 600, height: 60 } };
    const overlay = screen("a", { grips: [frame], line });
    expect(gripAt(overlay, 500, 603).sides).toBe("");
    expect(gripAt(overlay, 500, 598).sides).toBe("n");
    expect(gripAt(overlay, 941, 661).sides).toBe("se");
    expect(gripAt(overlay, 500, 605)).toBeNull();
    expect(gripAt(overlay, 640, 630)).toBeNull();
    // A place that is good enough is the recorded one.
    expect(toAction(overlay, "drag", ["500", "603", "180", "290"])).toBe(frameToLine(frame, line));
    expect(toAction(overlay, "drag", ["500", "598", "503", "571"])).toBe("drag:500,598,500,568");
    const box = screen("b", { grips: [{ ...frame, kind: "box" }], selecting: true, line });
    expect(gripAt(box, 640, 630).sides).toBe("");
    expect(gripAt(box, 645, 655).sides).toBe("s");
  });
  it("finds the keys that do the same as a click", () => {
    const search = target("Search", { role: "combobox", focused: true, value: "" });
    const agree = target("I agree", { role: "checkbox" });
    const japanese = target("Japanese", { role: "option" });
    const page = screen("a", { targets: [search, agree, japanese] });
    const click = (control) => byKeyboard(page, `click:${targetKey(control)}`);
    expect(click(agree)).toBe("key:Tab");
    expect(click(japanese)).toBe("type:Japanese");
    search.value = "Japanese";
    expect(click(japanese)).toBe("key:Enter");
    expect(click(search)).toBe("key:Enter");
    agree.focused = true;
    expect(click(agree)).toBe("key:Space");
    expect(byKeyboard(page, "drag:1,2,3,4")).toBe("key:Enter");
    expect(byKeyboard(page, "wait")).toBe("wait");
    const box = { x: 256, y: 540, width: 768, height: 72 };
    expect(byKeyboard({ ...page, drawn: box }, "wait")).toBe("key:ArrowDown");
    expect(byKeyboard({ ...page, drawn: { ...box, y: 580 } }, "wait")).toBe("wait");
  });
  it("tries a few languages of a long list, and keys only for a keyboard", () => {
    const options = ["Czech", "Dutch", "Japanese"].map((name) => target(name, { role: "option" }));
    const list = screen("a", { targets: options, popup: true });
    const names = choices(list, { pair: [["From", "Japanese"]] });
    expect(names.join()).toContain("Japanese");
    expect(names.join()).not.toContain("Dutch");
    expect(names).not.toContain("key:Tab");
    expect(choices(list, { keyboard: true })).toContain("key:Tab");
  });
});

describe("the obvious way through an evening", () => {
  const words = WORDS["en-US"];
  const line = lineBox(scenarios["en-evening-keyboard"].pc.nextFilm);
  const at = (watching, extra = {}) =>
    screen("a", {
      line,
      grips: [],
      subtitle: "…",
      targets: [
        target("Select subtitle area", { main: true }),
        target(words.lastAreas, { main: true }),
        target(words.close),
      ],
      watching: { film: 0, seen: [false, false], session: null, read: false, ...watching },
      ...extra,
    });
  const click = (name) => `click:main|button|${name}|0`;
  const last = { begin: "last", mend: "again" };

  it("starts, mends the area for the next film, stops and closes", () => {
    const next = { film: 1, seen: [true, false] };
    expect(withMouse(at(), words, last)).toBe(click(words.lastAreas));
    expect(withMouse(at(next), words, last)).toBe(click("Select subtitle area"));
    const stop = { targets: [target(words.stop, { main: true })] };
    const lost = at({ ...next, session: "running" }, stop);
    expect(withMouse(lost, words, last)).toBe(click(words.stop));
    const frame = { kind: "frame", box: { x: 340, y: 600, width: 600, height: 60 } };
    expect(withMouse({ ...lost, grips: [frame] }, words, { mend: "move" })).toBe(
      frameToLine(frame, line),
    );
    expect(withMouse(at({ ...next, session: "running", read: true }, stop), words, last)).toBe(
      "wait",
    );
    expect(withMouse(at({ film: 1, seen: [true, true] }), words, last)).toBe(click(words.close));
  });
  it("redraws a box that does not hold the line", () => {
    const main = target("Confirm and start", { main: true });
    const box = { kind: "box", box: scenarios["zh-evening"].pc.lastNight.area };
    const selecting = { selecting: true, targets: [main, target(words.redraw)], grips: [box] };
    expect(withMouse(at({ film: 1 }, selecting), words, last)).toBe(click(words.redraw));
    expect(withMouse(at({ film: 1 }, { ...selecting, targets: [], grips: [] }), words, last)).toBe(
      `drag:${boxAround(line).join(",")}`,
    );
    const first = { ...selecting, line: lineBox(scenarios["zh-evening"].pc.film) };
    expect(withMouse(at({}, first), words, last)).toBe(click("Confirm and start"));
  });
  it("moves the box to the next film with the arrow keys", () => {
    const line = { x: 180, y: 305, width: 230, height: 32 };
    const drawn = { x: 340, y: 600, width: 600, height: 60 };
    const move = (box) =>
      withKeyboard({ ...at({ film: 1 }), selecting: true, line, drawn: box }, words, AGAIN);
    expect(move(drawn)).toBe("key:ArrowUp");
    expect(move({ ...drawn, y: 100 })).toBe("key:ArrowDown");
    expect(move({ ...drawn, y: 300 })).toBe("key:ArrowLeft");
    expect(move({ ...drawn, x: 100, y: 300 })).toBe("key:Enter");
    const next = at({ film: 1, seen: [true, false] });
    expect(withKeyboard(next, words, AGAIN)).toBe("key:Control+Alt+R");
  });
  it("uses the shortcuts and automatic finding without a mouse", () => {
    const next = { film: 1, seen: [true, false] };
    expect(withKeyboard(at(), words, FIND)).toBe("key:Control+Alt+T");
    expect(withKeyboard(at({ ...next, session: "running" }), words, FIND)).toBe(
      "key:Control+Alt+T",
    );
    const link = target(words.find, { focused: true });
    expect(withKeyboard(at(next, { targets: [link] }), words, FIND)).toBe("key:Enter");
    const toggle = target(words.findSwitch, { role: "checkbox", focused: true, checked: false });
    expect(withKeyboard(at(next, { targets: [toggle] }), words, FIND)).toBe("key:Space");
    expect(withKeyboard(at({ ...next, finds: true }), words, FIND)).toBe("key:Control+Alt+R");
    expect(withKeyboard(at({ film: 1, seen: [true, true] }), words, FIND)).toBe("key:Alt+F4");
  });
});

describe("the areas of a session", () => {
  const AREA = { x: 340, y: 600, width: 600, height: 60 };
  const other = { x: 80, y: 40, width: 500, height: 60 };
  const begin = (options) => {
    const areas = new SubtitleAreas();
    areas.begin({ areas: [{ ...AREA, plate: 1 }] }, options);
    return areas;
  };
  it("are joined, split, pinned and kept for the next session", () => {
    const areas = begin();
    areas.edit({ kind: "add", region: other });
    areas.edit({ kind: "pin", plate: 2, x: 10, y: 20 });
    areas.edit({ kind: "merge", from: 1, into: 2 });
    expect(areas.snapshot().areas.map(({ plate }) => plate)).toEqual([2, 2]);
    const next = new SubtitleAreas();
    next.begin(areas.toSave());
    expect(next.snapshot()).toMatchObject({ pins: [{ plate: 2, x: 10, y: 20 }], autoFind: false });
    next.edit({ kind: "split", plate: 2 });
    expect(next.list.map(({ plate }) => plate)).toEqual([2, 3]);
    next.edit({ kind: "remove", id: 1 });
    expect(next.pins).toEqual([]);
    next.edit({ kind: "remove", id: 2 });
    expect(next.toSave()).toBeNull();
  });
  it("refuse what the app refuses", () => {
    const areas = begin();
    const refuses = (edit, code) => {
      let thrown;
      try {
        areas.edit(edit);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(code);
    };
    refuses({ kind: "add", region: { ...other, width: 20 } }, "AREA_INVALID");
    refuses({ kind: "adjust", id: 1, region: { x: 900 } }, "AREA_INVALID");
    refuses({ kind: "remove", id: 9 }, "AREA_NOT_FOUND");
    refuses({ kind: "split", plate: 1 }, "AREA_NOT_FOUND");
    for (let count = 1; count < 6; count += 1) areas.edit({ kind: "add", region: other });
    refuses({ kind: "add", region: other }, "AREA_LIMIT");
  });
  it("ask once about one of the user's areas after 90 quiet seconds", () => {
    const areas = begin();
    areas.edit({ kind: "add", region: other });
    expect(areas.pass(45, [1, 2]).question).toBeNull();
    expect(areas.pass(45, [2]).question).toBeNull();
    expect(areas.hidden()).toBeDefined();
    expect(areas.pass(45, [2]).question).toEqual({ kind: "quietArea", id: 1 });
    expect(areas.pass(45, [2]).question).toBeNull();
    areas.edit({ kind: "adjust", id: 1, region: { ...other, y: other.y + 80 } });
    expect(areas.hidden()).toBeUndefined();
  });
  it("offer the user's only area the place of the lines once, and never its removal", () => {
    const areas = begin();
    areas.pass(45, []);
    expect(areas.moved(other)).toBeNull();
    expect(areas.pass(45, []).question).toBeNull();
    expect(areas.moved(other)).toEqual({ kind: "movedArea", id: 1, region: other, read: false });
    expect(areas.moved(other)).toBeNull();
    areas.edit({ kind: "redraw", id: 1, region: other });
    expect(areas.list).toMatchObject([other]);
    expect(areas.hidden()).toBeUndefined();
  });
  it("redraws a drawn area and releases its pinned translation", () => {
    const areas = begin();
    areas.edit({ kind: "pin", plate: 1, x: 10, y: 20 });
    areas.edit({ kind: "redraw", id: 1, region: other });
    expect(areas.snapshot()).toMatchObject({ areas: [{ id: 1, ...other }], pins: [] });
  });
  it("that the app found go by themselves, and stay away where the user removed one", () => {
    const areas = new SubtitleAreas();
    areas.begin({}, { autoFind: true, limit: 1 });
    expect(areas.find(AREA)).toBe(true);
    expect(areas.find(AREA)).toBe(false);
    areas.heard({ id: 1 });
    expect(areas.find(other)).toBe(false);
    areas.pass(45, []);
    // The limit is one, so the quiet one makes room.
    expect(areas.find(other)).toBe(true);
    expect(areas.list).toHaveLength(1);
    expect(areas.pass(45, []).went).toBe(true);
    areas.find(other);
    expect(areas.edit({ kind: "remove", id: 3 })).toBeNull();
    expect(areas.find(other)).toBe(false);
    areas.pass(90, []);
    areas.find(other);
    expect(areas.edit({ kind: "remove", id: 4 }).kind).toBe("repeatedDelete");
    areas.edit({ kind: "ignoreSpot", region: other });
    areas.pass(900, []);
    expect(areas.find(other)).toBe(false);
  });
});

describe("a visit", () => {
  const persona = { id: "test", reads: "glance", patience: 3 };
  const recording = new Recording({});
  const long = "This sentence is much too long for a person who only glances at a screen.";
  recording.add(
    screen("a", {
      texts: [
        { text: "Welcome", heading: true },
        { text: long, box: { x: 100, y: 100, width: 300, height: 40 } },
        { text: `${long} Out of sight.`, box: { x: 1290, y: 100, width: 300, height: 40 } },
        { text: long, control: true },
        { text: "Short" },
      ],
    }),
  );
  recording.add(screen("b"));
  recording.connect("a", "wait", "b");
  recording.connect("b", "wait", "b");
  const wait = { verb: "wait", args: [], expect: "", action: "wait" };

  it("hides long text until the person stops to read it", () => {
    const visit = begin(persona, recording, "");
    expect(hiddenTexts(visit, recording.screens.a).map(({ number }) => number)).toEqual([1]);
    visit.read.push(long);
    expect(hiddenTexts(visit, recording.screens.a)).toEqual([]);
    expect(weight("字幕")).toBe(4);
  });
  it("covers only the part of a text that is on the screen", () => {
    const wide = { x: 1200, y: 700, width: 300, height: 40 };
    expect(onScreen(wide)).toEqual({ left: 1198, top: 698, width: 82, height: 22 });
    expect(onScreen({ ...wide, x: -400 })).toBeNull();
  });
  it("loses patience on a screen that stays the same, and regains it on a new one", () => {
    const visit = begin(persona, recording, "");
    const nothing = { verb: "click", args: ["1", "1"], expect: "", action: null };
    act(visit, recording, nothing);
    expect(visit.patience).toBe(2);
    act(visit, recording, wait);
    expect(visit.patience).toBe(3);
    act(visit, recording, wait);
    act(visit, recording, wait);
    expect(visit.ended).toBeNull();
    expect(act(visit, recording, wait)).toMatch(/had enough/);
    expect(visit.ended.how).toBe("patience");
    expect(minutes(visit)).toBeCloseTo(3.1, 1);
  });
  it("says what a screen reader would", () => {
    const at = target("", { focused: true, role: "checkbox", checked: false });
    expect(focusSpeech(screen("a", { targets: [at] }))).toBe("no name, checkbox, off");
    const waiting = { ...at, role: "button", checked: undefined, unavailable: true };
    waiting.description = "Agree to the terms first.";
    expect(focusSpeech(screen("a", { targets: [waiting] }))).toBe(
      "no name, button, not available, Agree to the terms first.",
    );
    expect(focusSpeech(screen("a"))).toBe("");
  });
});

describe("the native stand-in", () => {
  const setup = (pc = {}) => {
    const events = [];
    const later = [];
    const desk = {
      show: vi.fn(),
      hide: vi.fn(),
      openSelector: vi.fn(),
      emit: async (name, payload) => void events.push([name, payload]),
      later: (action) => later.push(action),
    };
    const reader = { kind: "pack", id: "korean", installed: false };
    const native = new NativeSide({
      frontend: { catalog: [{ tag: "ko", readers: [reader] }], sampleTranslations: {} },
      settings: {
        sourceLanguage: "ja",
        suggestNewPlace: true,
        targetLanguage: "zh-CN",
        translation: { localEngine: {} },
      },
      pc: { ...scenarios["zh-anime"].pc, answers: FIXED_ANSWERS, ...pc },
      desk,
    });
    return { native, events, later };
  };
  const last = (events, name) => events.findLast(([event]) => event === name)?.[1];
  async function translate({ native, later }, region) {
    native.on_request_area_selection({ requestId: "r", startTranslation: true });
    await native.on_complete_area_selection({ requestId: "r", region, startTranslation: true });
    await native.answer("prepare_translation", { requestId: "r", areas: "drawn" });
    await native.answer("start_translation", { requestId: "r" });
    await later.pop()();
  }
  const OVER = { x: 340, y: 600, width: 600, height: 60 };

  it("downloads only while the user waits, and finishes", async () => {
    const { native, events } = setup();
    let installed = false;
    const install = native.answer("wizard_install_engine", {}).then(() => (installed = true));
    for (let waits = 0; waits < 8; waits += 1) {
      expect(installed).toBe(false);
      await native.wait();
    }
    await install;
    expect(last(events, "wizard-output").line).toMatch(/trial/);
    expect(native.on_get_engine_status().phase).toBe("ready");
  });
  it("fails once on a bad network and then continues where it stopped", async () => {
    const { native } = setup({ downloadFails: true });
    const install = native.answer("wizard_install_engine", {});
    install.catch(() => {});
    for (let waits = 0; waits < 3; waits += 1) await native.wait();
    await expect(install).rejects.toMatch(/ENGINE_DOWNLOAD_REQUEST/);
    expect(native.saved).toBe(2);
    const again = native.answer("wizard_install_engine", {});
    for (let waits = 0; waits < 6; waits += 1) await native.wait();
    await again;
    expect(native.installed).toBe(true);
  });
  it("translates a line that the area covers, and nothing beside it", async () => {
    const hit = setup();
    await translate(hit, OVER);
    expect(last(hit.events, "translation-update").displayState).toBe("translated");
    expect(hit.native.seen[0]).toBeGreaterThan(0);
    const miss = setup();
    await translate(miss, { ...OVER, y: 100 });
    expect(last(miss.events, "translation-update").displayState).toBe("noSubtitleText");
    expect(miss.native.seen[0]).toBe(0);
    expect(covers({ ...OVER, width: 100 })).toBe(false);
  });
  it("reads Korean only with Korean chosen and its reader installed", async () => {
    const korean = setup(scenarios["zh-korean"].pc);
    korean.native.settings.sourceLanguage = "ko";
    await translate(korean, OVER);
    expect(korean.native.seen[0]).toBe(0);
    korean.native.catalog[0].readers[0].installed = true;
    await korean.native.wait();
    await korean.native.wait();
    expect(korean.native.seen[0]).toBeGreaterThan(0);
  });
  it("answers what Setup and Home ask of a new PC", async () => {
    const { native } = setup();
    const ask = (command, args = {}) => native.answer(command, args);
    expect(await ask("get_engine_status")).toEqual({ phase: "notInstalled" });
    expect(await ask("refresh_engine_status")).toEqual({ phase: "notInstalled" });
    expect(await ask("get_system_ui_language")).toBe("zh-CN");
    expect(await ask("get_ocr_languages")).toContain("zh-Hans-CN");
    expect(await ask("get_subtitle_languages")).toHaveLength(1);
    expect(await ask("wizard_existing_engine")).toBe(false);
    expect((await ask("wizard_downloads")).verified).toBe(false);
    expect((await ask("get_display_context")).lastAreas).toBe(false);
    // The app asks about usage statistics once, whatever the answer was.
    expect((await ask("usage_status", { prompt: true })).ask).toBe(true);
    expect(await ask("usage_invitation_shown")).toBe(true);
    expect(await ask("usage_status", { prompt: true })).toMatchObject({
      ask: false,
      enabled: false,
    });
    await ask("usage_choose", { enabled: true });
    expect((await ask("usage_status", { prompt: false })).enabled).toBe(true);
    await ask("save_settings", { settings: { sourceLanguage: "ko" } });
    await ask("set_ui_language", { language: "en" });
    expect(await ask("get_settings")).toMatchObject({ sourceLanguage: "ko", uiLanguage: "en" });
  });
  it("shows and hides the windows of Setup", async () => {
    const { native, events } = setup();
    const { desk } = native;
    desk.quit = vi.fn();
    await native.answer("open_engine_wizard", {});
    expect(desk.show).toHaveBeenLastCalledWith("wizard");
    await native.answer("close_engine_wizard", { modelDownloaded: true, selectedModel: null });
    expect(desk.hide).toHaveBeenLastCalledWith("wizard");
    expect(last(events, "engine-wizard-closed").modelDownloaded).toBe(true);
    await native.answer("show_main_after_setup", {});
    expect(desk.show).toHaveBeenLastCalledWith("main");
    await native.answer("quit_initial_setup", {});
    expect(desk.quit).toHaveBeenCalled();
  });
  it("tests a sample and installs a reader", async () => {
    const { native, events } = setup();
    native.frontend.sampleTranslations = { "ja-JP": ["橋"], "zh-CN": ["桥"] };
    const sample = { sourceText: "橋", targetLanguage: "zh-CN" };
    expect(await native.answer("wizard_test_translation", sample)).toMatchObject({
      translatedText: "桥",
    });
    for (const [command, waits] of [
      ["wizard_start_service", 1],
      ["install_recognition_pack", 2],
    ]) {
      const done = native.answer(command, { id: "korean" });
      await vi.waitFor(() => expect(native.job).not.toBeNull());
      for (let count = 0; count < waits; count += 1) await native.wait();
      await done;
    }
    expect(last(events, "recognition-pack").state).toBe("finished");
  });
  it("lets a session change and end", async () => {
    const visit = setup();
    const { native, events } = visit;
    await translate(visit, OVER);
    const edit = (change) => native.answer("edit_capture_areas", { edit: change });
    await edit({ kind: "add", region: { ...OVER, y: 20 } });
    await edit({ kind: "adjust", id: 1, region: { y: 610 } });
    await edit({ kind: "autoFind", on: true });
    expect((await edit({ kind: "remove", id: 2 })).areas).toHaveLength(1);
    await expect(edit({ kind: "merge", from: 1, into: 9 })).rejects.toBe("AREA_NOT_FOUND");
    expect((await native.answer("get_subtitle_plate", {})).captureExcluded).toBe(true);
    expect((await native.answer("get_translation_shortcut_target", {})).hasSavedArea).toBe(true);
    await native.answer("set_overlay_click_through", { ignore: false });
    expect(native.desk.clickThrough).toBe(false);
    const pair = { sourceLanguage: "en", targetLanguage: "zh-CN" };
    expect(await native.answer("change_translation_languages", pair)).toMatchObject(pair);
    await native.answer("exit_translation", { returnHome: true });
    expect(last(events, "translation-exited").returnHome).toBe(true);
    expect(native.summary().session).toBeNull();
    await native.answer("prepare_translation", { requestId: "r2", areas: "last" });
    const cancel = (requestId) => native.answer("cancel_translation_preparation", { requestId });
    expect(await cancel("other")).toBe(false);
    expect(await cancel("r2")).toBe(true);
    await native.answer("prepare_translation", { requestId: "r3", areas: "last" });
    await native.answer("stop_translation", {});
    expect(native.session).toBeNull();
    await expect(edit({ kind: "autoFind", on: true })).rejects.toBe("AREA_EDIT_UNAVAILABLE");
  });

  const AREA = scenarios["zh-evening"].pc.lastNight.area;
  const evening = () => {
    const visit = setup(scenarios["zh-evening"].pc);
    visit.native.homeShown = true;
    visit.start = async (areas) => {
      await visit.native.answer("prepare_translation", { requestId: "r", areas });
      await visit.native.answer("start_translation", { requestId: "r" });
      await visit.later.pop()();
    };
    visit.edit = async (edit) => {
      await visit.native.answer("edit_capture_areas", { edit });
      await visit.later.pop()();
    };
    return visit;
  };
  it("comes back from last night with its area and a model that is not loaded", async () => {
    const { native, later } = evening();
    const ask = (command, args = {}) => native.answer(command, args);
    expect(await ask("get_engine_status")).toMatchObject({ phase: "notRunning" });
    expect((await ask("usage_status", { prompt: true })).ask).toBe(false);
    expect(await ask("get_capture_region")).toEqual(AREA);
    await ask("prepare_translation", { requestId: "r", areas: "last" });
    const ready = ask("make_engine_ready");
    // The model goes on loading when the user cancels the start.
    await ask("cancel_translation_preparation", { requestId: "r" });
    await native.wait();
    expect((await ready).phase).toBe("ready");
    await expect(ask("start_translation", { requestId: "r" })).rejects.toHaveProperty("code");
    expect(later).toEqual([]);
  });
  it("goes on to the next film once the first one was translated", async () => {
    const { native, events, start, edit } = evening();
    for (let waits = 0; waits < 4; waits += 1) await native.wait();
    expect(native.film).toBe(0);
    await start("last");
    expect(native.seen).toEqual([1, 0]);
    await native.wait();
    await native.wait();
    expect(native.subtitle()).toBe("");
    await native.wait();
    expect(native.film).toBe(1);
    expect(native.reading()).toEqual([]);
    expect(last(events, "subtitle-activity").state).toBe("waiting");
    await native.afterWait();
    expect(last(events, "capture-area-suggestion")).toBeUndefined();
    await native.wait();
    await native.afterWait();
    expect(last(events, "capture-area-suggestion")).toMatchObject({ kind: "movedArea", id: 1 });
    const [x, y, right, bottom] = boxAround(native.place());
    const region = { x, y, width: right - x, height: bottom - y };
    await edit({ kind: "add", region });
    expect(native.seen).toEqual([2, 1]);
    // Each area has its own line.
    const lines = events.filter(([name]) => name === "translation-update").slice(-2);
    expect(lines.map(([, { areaId, displayState }]) => [areaId, displayState])).toEqual([
      [1, "noSubtitleText"],
      [2, "translated"],
    ]);
    await native.answer("stop_translation", {});
    expect(native.savedAreas().areas).toHaveLength(2);
    // The selector still opens with the box that was confirmed in it.
    expect(await native.answer("get_capture_region", {})).toEqual(AREA);
    await start("last");
    expect(native.reading()).toEqual([2]);
  });
  it("knows both shortcuts, and the ones that the user sets instead", async () => {
    const { native } = evening();
    expect(native.shortcut("Control+Alt+R")).toBe("select");
    expect(native.shortcut("Ctrl+Alt+t")).toBe("continue");
    expect(native.shortcut("Enter")).toBeUndefined();
    const set = (config) => native.answer("set_translation_shortcuts", { config });
    await expect(set({ selectArea: "F8", startSaved: "F8" })).rejects.toBe("DUPLICATE_SHORTCUT");
    await set({ enabled: true, selectArea: "Ctrl+F8", startSaved: "Ctrl+F9" });
    expect(native.shortcut("Control+F9")).toBe("continue");
    expect(native.shortcut("Control+Alt+R")).toBeUndefined();
    expect(setup().native.shortcut("Control+Alt+R")).toBeUndefined();
  });
  it("refuses a second session, a second selector and a language without a reader", async () => {
    const { native, start, events } = evening();
    await start("last");
    const refuses = (command, args) => expect(native.answer(command, args)).rejects;
    await refuses("prepare_translation", { requestId: "r2" }).toMatch(/already running/);
    await refuses("request_area_selection", { requestId: "r2" }).toMatch(/Stop translation/);
    await refuses("change_translation_languages", {
      sourceLanguage: "ko",
      targetLanguage: "zh-CN",
    }).toEqual({ code: "OCR_UNAVAILABLE", detail: "packMissing" });
    expect(last(events, "session-languages-changed")).toBeUndefined();
  });
  it("finds the subtitle by itself when that is on", async () => {
    const visit = setup();
    visit.native.settings.findSubtitles = true;
    await visit.native.answer("prepare_translation", { requestId: "r", areas: "find" });
    await visit.native.answer("start_translation", { requestId: "r" });
    await visit.later.pop()();
    expect(last(visit.events, "capture-areas-changed").areas[0].origin).toBe("found");
    expect(visit.native.seen[0]).toBeGreaterThan(0);
  });
  it("reports a command that nobody answers", async () => {
    const { native } = setup();
    await expect(native.answer("make_coffee", {})).rejects.toMatch(/make_coffee/);
    expect(native.unanswered).toEqual(["make_coffee"]);
  });
});

describe("findings", () => {
  const troubles = [
    { id: "a-1", run: "a", persona: "one", place: "p", bad: "annoyed", words: "Hm.", picture: "1" },
    { id: "b-1", run: "b", persona: "two", place: "p", bad: "stopped", words: "No.", picture: "2" },
  ];
  const runs = ["a", "b", "c", "d"].map((id) => ({ id, places: id === "d" ? [] : ["p"] }));
  it("count the runs that met a problem among those that reached its place", () => {
    const [finding] = summarize(
      [{ title: "T", what: "W", troubles: ["a-1", "b-1"] }],
      troubles,
      runs,
    );
    expect(finding).toMatchObject({ severity: "Stops people", met: 2, reached: 3, picture: "2" });
  });
  it("does not call a problem a stop when the tester got there in the end", () => {
    const [finding] = summarize(
      [{ title: "T", what: "W", troubles: ["a-1", "b-1"], places: ["elsewhere"] }],
      troubles,
      [...runs.map((run) => ({ ...run, gotThere: true })), { id: "z", places: ["elsewhere"] }],
    );
    expect(finding).toMatchObject({ severity: "Slows people down", met: 2, reached: 4 });
  });
  it("must cite troubles and stand-ins that exist", () => {
    const wrong = [{ title: "T", what: "W", troubles: ["x"], standIns: ["magic"] }];
    expect(findingProblems(wrong, troubles, STAND_INS)).toHaveLength(2);
    expect(
      findingProblems([{ title: "T", what: "W", troubles: ["a-1"] }], troubles, STAND_INS),
    ).toEqual([]);
  });
});

describe("the obvious ways through an evening", () => {
  const inWindow = (name, more) => ({ ...target(name, more), window: "main" });
  const after = (seen, more) => ({
    ...screen("a", { targets: [], ...more }),
    grips: [],
    watching: { film: 0, seen, session: null, read: false, finds: false },
  });
  const words = WORDS["en-US"];

  it("find a button on Home that also shows its shortcut", () => {
    const button = inWindow("Use last areas Ctrl+Alt+T");
    const home = after([false, false], { targets: [button] });
    expect(withMouse(home, words, { begin: "last", mend: "again" })).toBe(
      `click:${targetKey(button)}`,
    );
  });

  it("turn on automatic finding with the keyboard and go Home before the shortcut", () => {
    const find = inWindow("Find subtitles automatically Beta", {
      role: "switch",
      checked: false,
      focused: true,
    });
    const settings = after([true, false], { targets: [find, inWindow("Home")] });
    settings.watching.film = 1;
    expect(withKeyboard(settings, words, FIND)).toBe("key:Space");
    settings.watching.finds = true;
    expect(withKeyboard(settings, words, FIND)).toBe("key:Tab");
    const home = after([true, false], { targets: [inWindow("Use last areas Ctrl+Alt+T")] });
    Object.assign(home.watching, { film: 1, finds: true });
    expect(withKeyboard(home, words, FIND)).toBe("key:Control+Alt+R");
  });
});
