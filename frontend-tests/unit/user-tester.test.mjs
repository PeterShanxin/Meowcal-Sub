import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { findingProblems, summarize } from "../../scripts/user-tester/findings.mjs";
import { FIXED_ANSWERS, NativeSide, STAND_INS } from "../../scripts/user-tester/native-side.mjs";
import { edit, plant } from "../../scripts/user-tester/plants.mjs";
import {
  byKeyboard,
  careful,
  choices,
  obvious,
  Recording,
  targetKey,
  toAction,
} from "../../scripts/user-tester/recording.mjs";
import { covers, DRAWN, scenarios } from "../../scripts/user-tester/scenarios.mjs";
import { firstRunValues } from "../../scripts/user-tester/starting-state.mjs";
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
});

describe("personas and scenarios", () => {
  it("belong together", () => {
    const directory = new URL("scripts/user-tester/personas/", root);
    for (const file of readdirSync(directory)) {
      const persona = JSON.parse(readFileSync(new URL(file, directory), "utf8"));
      expect(`${persona.id}.json`).toBe(file);
      expect(scenarios).toHaveProperty(persona.scenario);
      expect(["glance", "skim", "everything"]).toContain(persona.reads);
      expect(persona.patience).toBeGreaterThan(2);
    }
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
    expect(hit.native.summary().goal).toBe(true);
    const miss = setup();
    await translate(miss, { ...OVER, y: 100 });
    expect(last(miss.events, "translation-update").displayState).toBe("noSubtitleText");
    expect(miss.native.summary().goal).toBe(false);
    expect(covers({ ...OVER, width: 100 })).toBe(false);
  });
  it("reads Korean only with Korean chosen and its reader installed", async () => {
    const korean = setup(scenarios["zh-korean"].pc);
    korean.native.settings.sourceLanguage = "ko";
    await translate(korean, OVER);
    expect(korean.native.summary().goal).toBe(false);
    korean.native.catalog[0].readers[0].installed = true;
    await korean.native.wait();
    await korean.native.wait();
    expect(korean.native.summary().goal).toBe(true);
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
    await ask("usage_choose", { enabled: true });
    expect(await ask("usage_status", { prompt: true })).toMatchObject({
      ask: false,
      enabled: true,
    });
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
    await expect(edit({ kind: "merge" })).rejects.toBe("AREA_EDIT_UNAVAILABLE");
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
  });
  it("finds the subtitle by itself when that is on", async () => {
    const visit = setup();
    visit.native.settings.findSubtitles = true;
    await visit.native.answer("prepare_translation", { requestId: "r", areas: "find" });
    await visit.native.answer("start_translation", { requestId: "r" });
    await visit.later.pop()();
    expect(last(visit.events, "capture-areas-changed").areas[0].origin).toBe("found");
    expect(visit.native.summary().goal).toBe(true);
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
      [...runs.map((run) => ({ ...run, translated: true })), { id: "z", places: ["elsewhere"] }],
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
