import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyLine,
  applyPackLine,
  failRows,
  formatBytes,
  itemProgress,
  preferDisplayLanguage,
  progressText,
  engineItems,
  builtInSubtitleLanguages,
  included,
  readerItems,
  stepsFor,
  totalBytes,
  type CoreDownloads,
  type ItemProgress,
} from "../../src/ui/setup-plan";
import { confirmUiLanguage } from "../../src/i18n";
import { applyLanguageSelection } from "../../src/ui/languages";

const shipped: CoreDownloads = {
  modelBytes: 1_133_080_512,
  runtimeBundled: true,
  runtimeBytes: null,
  verified: false,
  accelerationBytes: null,
};

describe("setup plan", () => {
  it("shows only the finish screen to an existing installation", () => {
    expect(stepsFor(true)).toEqual(["ready"]);
    expect(stepsFor(false)).toEqual(["welcome", "languages", "downloads", "install", "ready"]);
  });

  it("lists the bundled runtime as included and the model at its exact size", () => {
    const items = engineItems(shipped);
    expect(items.map((item) => [item.id, item.bytes, item.approximate ?? false])).toEqual([
      ["runtime", 0, false],
      ["model", 1_133_080_512, false],
    ]);
    expect(items[0].detail).toBe("");
  });

  it("lists a downloaded runtime with its size", () => {
    const items = engineItems({ ...shipped, runtimeBundled: false, runtimeBytes: 21_000_000 });
    expect(items[0]).toMatchObject({ id: "runtime", bytes: 21_000_000 });
  });

  it("adds Snapdragon acceleration only where Core would download it", () => {
    expect(engineItems({ ...shipped, accelerationBytes: 0 })).toHaveLength(2);
    const items = engineItems({ ...shipped, accelerationBytes: 113_000_000 });
    expect(items[2]).toMatchObject({ id: "acceleration", bytes: 113_000_000 });
    expect(items.every(included)).toBe(true);
  });

  it("falls back to the model's known size when Core cannot report sizes", () => {
    const [, model] = engineItems(null);
    expect(model).toMatchObject({ bytes: 1_133_080_512, approximate: true });
  });

  it("counts each embedded subtitle language once, in the interface language", () => {
    const builtIn = builtInSubtitleLanguages();
    expect(builtIn).toHaveLength(15);
    expect(new Set(builtIn).size).toBe(15);
    expect(builtIn).toContain("Filipino");
    expect(builtIn).not.toContain("Korean");
    confirmUiLanguage("zh-CN");
    expect(builtInSubtitleLanguages()).toContain("日语");
  });

  it("preselects only a missing reader needed by the chosen language", () => {
    expect(readerItems(undefined, new Map()).filter(included)).toEqual([]);
    const readers = readerItems("eslav", new Map());
    expect(readers.filter(included)).toEqual([
      expect.objectContaining({
        id: "reader:eslav",
        name: "Russian and Ukrainian subtitle reader",
        bytes: 7_887_627,
      }),
    ]);
    expect(totalBytes([...engineItems(shipped), ...readers])).toBe(1_140_968_139);
  });

  it("honors individual choices, including declining the preselected reader", () => {
    const readers = readerItems(
      "eslav",
      new Map([
        ["eslav", false],
        ["th", true],
      ]),
    );
    expect(readers.filter(included).map((item) => item.detail)).toEqual(["Thai"]);
    expect(totalBytes(readers)).toBe(7_891_015);
  });

  it("counts each shared download once and only lists admitted languages", () => {
    confirmUiLanguage("zh-CN");
    const readers = readerItems(
      undefined,
      new Map([
        ["eslav", true],
        ["cyrillic", true],
        ["korean", true],
        ["th", true],
        ["ta", true],
      ]),
    );
    expect(readers.map((row) => row.detail).sort()).toEqual(
      ["韩语", "俄语和乌克兰语", "哈萨克语和蒙古语", "泰语", "泰米尔语"].sort(),
    );
    expect(totalBytes(readers)).toBe(45_131_919);
  });

  it.each([
    [1_133_080_512, "1.13 GB"],
    [113_000_000, "113 MB"],
    [9_400_000, "9.4 MB"],
    [512, "1 KB"],
    [0, "0 MB"],
  ])("formats %d bytes as %s", (bytes, label) => {
    expect(formatBytes(bytes)).toBe(label);
  });
});

describe("setup item progress", () => {
  it.each([
    ["Runtime: 35%", "runtime", 35],
    ["Translation runtime verified.", "runtime", 100],
    ["Preparing the bundled translation runtime...", "runtime", undefined],
    ["Downloading Tencent HY-MT (about 1.1 GB)...", "model", undefined],
    ["Model: 42% (ETA: 168s)", "model", 42],
    ["Model download reconnecting.", "model", undefined],
    ["HY-MT model already downloaded.", "model", 100],
    ["Verifying the HY-MT model...", "model", 100],
    ["Warming up and checking a sample translation...", "model", undefined],
    ["Local Translation Engine verified.", "model", undefined],
    ["Downloading the optional Snapdragon translation runtime...", "acceleration", undefined],
    ["Acceleration 2/4: 50% (ETA: 9s)", "acceleration", 38],
    ["Acceleration: 100%", "acceleration", 100],
  ])("assigns %s to %s at %s%%", (line, id, percent) => {
    expect(itemProgress(line)).toEqual(percent === undefined ? { id } : { id, percent });
  });

  it("ignores lines that name no item", () => {
    expect(itemProgress("Checking Windows, memory, and storage...")).toBeNull();
  });

  const order = ["runtime", "model", "acceleration"] as const;
  const waiting = (): Record<string, ItemProgress> => ({
    runtime: { state: "waiting" },
    model: { state: "waiting" },
    acceleration: { state: "waiting" },
  });

  it("completes earlier items when a later one starts, and only those", () => {
    const rows = applyLine(waiting(), order, "Model: 5%")!;
    expect(rows.runtime.state).toBe("done");
    expect(rows.model).toMatchObject({ state: "active", percent: 5 });
    expect(rows.acceleration.state).toBe("waiting");
  });

  it("shows the sample check on the model row after an existing model", () => {
    let rows = applyLine(waiting(), order, "HY-MT model already downloaded.")!;
    rows = applyLine(rows, order, "Warming up and checking a sample translation...")!;
    expect(rows.model).toMatchObject({ state: "active", percent: 100 });
    expect(progressText(rows.model)).toBe("Checking the engine…");
  });

  it("shows the backend comparison on the acceleration row after its download", () => {
    let rows = applyLine(waiting(), order, "Acceleration 2/2: 100%")!;
    rows = applyLine(rows, order, "Checking Automatic translation performance...")!;
    rows = applyLine(rows, order, "Automatic trial: 2/3")!;
    expect(rows.model.state).toBe("done");
    expect(rows.acceleration).toMatchObject({ state: "active", percent: 100 });
    expect(progressText(rows.acceleration)).toBe("Testing translation performance · option 2 of 3");
  });

  it("shows the backend comparison on the model row without acceleration", () => {
    const rows = applyLine(
      { runtime: { state: "done" }, model: { state: "active", percent: 100 } },
      ["runtime", "model"],
      "Checking Automatic translation performance...",
    )!;
    expect(progressText(rows.model)).toBe("Checking translation performance…");
  });

  it("leaves skipped acceleration alone during the backend comparison", () => {
    const rows = applyLine(
      waiting(),
      order,
      "The existing translation runtime is ready; Snapdragon acceleration is unavailable.",
    )!;
    expect(applyLine(rows, order, "Automatic trial: 1/2")).toBeNull();
  });

  it("keeps the last percent and wording through status-only lines", () => {
    let rows = applyLine(waiting(), order, "Model: 40% (ETA: 90s)")!;
    rows = applyLine(rows, order, "Model download waiting for data.")!;
    expect(rows.model.percent).toBe(40);
    expect(progressText(rows.model)).toBe("Waiting for download data…");
  });

  it("shows unavailable acceleration as non-blocking", () => {
    const rows = applyLine(
      waiting(),
      order,
      "The existing translation runtime is ready; Snapdragon acceleration is unavailable.",
    )!;
    expect(rows.acceleration).toEqual({ state: "skipped", unavailable: true });
    expect(progressText(rows.acceleration)).toBe(
      "Unavailable on this PC. Translation still works.",
    );
  });

  it("fails the row that was active when a download stops", () => {
    const rows = applyLine(waiting(), order, "Model: 34%")!;
    const failed = failRows(rows, false);
    expect(failed.model).toMatchObject({ state: "failed", percent: 34 });
    expect(failed.runtime.state).toBe("done");
  });

  it("fails the engine, not the downloaded model, when the engine check stops", () => {
    let rows = applyLine(waiting(), order, "HY-MT model already downloaded.")!;
    rows = applyLine(rows, order, "Warming up and checking a sample translation...")!;
    const failed = failRows(rows, false);
    expect(failed.runtime.state).toBe("failed");
    expect(failed.model.state).toBe("done");
    expect(failed.acceleration.state).toBe("waiting");
  });

  it("fails the model when Core stops while it verifies the download", () => {
    const rows = applyLine(waiting(), order, "Verifying the HY-MT model...")!;
    expect(failRows(rows, false).model.state).toBe("failed");
  });

  it("fails the engine when a finished install cannot start it", () => {
    const failed = failRows({ runtime: { state: "done" }, model: { state: "done" } }, true);
    expect(failed.runtime.state).toBe("failed");
    expect(failed.model.state).toBe("done");
  });

  it("ignores a line for an item that is not in this install", () => {
    const rows = waiting();
    delete rows.acceleration;
    expect(applyLine(rows, ["runtime", "model"], "Acceleration 1/2: 10%")).toBeNull();
  });

  it("shows the reader's download and keeps its percent through a stall", () => {
    let row: ItemProgress | null = { state: "active" };
    expect(progressText(row, 9_400_000)).toBe("Preparing…");
    row = applyPackLine(row, "Recognition pack: 50% (ETA: 12s)")!;
    expect(row.percent).toBe(50);
    expect(progressText(row, 9_400_000)).toBe("4.7 of 9.4 MB · About 12 sec left");
    row = applyPackLine(row, "Recognition pack download reconnecting.")!;
    expect(row.percent).toBe(50);
    expect(progressText(row, 9_400_000)).toBe("Reconnecting…");
    expect(applyPackLine({ state: "waiting" }, "Recognition pack: 10%")).toBeNull();
    expect(applyPackLine({ state: "active" }, "Model: 10%")).toBeNull();
  });
});

describe("first-run language pair", () => {
  const pair = { sourceLanguage: "en-US", targetLanguage: "zh-CN" };

  it.each([
    [["zh-CN", "en-US"], "zh-CN"],
    [["en-GB", "ja-JP"], "en-US"],
    [["ko-KR"], "ko-KR"],
    [["xx-YY", "ja-JP", "fr-FR"], "ja-JP"],
  ])("translates into %j and leaves the subtitle language open", (display, targetLanguage) => {
    expect(preferDisplayLanguage(pair, display)).toEqual({ sourceLanguage: "", targetLanguage });
  });

  it("starts from the pair the backend ships", () => {
    const config = readFileSync("src-tauri/src/config.rs", "utf8");
    expect(config).toContain(`source_language: "${pair.sourceLanguage}".to_string()`);
    expect(config).toContain(`target_language: "${pair.targetLanguage}".to_string()`);
  });

  it("keeps a stored pair that someone chose", () => {
    const chosen = { sourceLanguage: "ja-JP", targetLanguage: "fr-FR" };
    expect(preferDisplayLanguage(chosen, ["zh-CN"])).toBe(chosen);
  });

  it("keeps the shipped subtitle language only for the person who picked it", () => {
    expect(preferDisplayLanguage(pair, ["zh-CN"], "en")).toEqual(pair);
    expect(preferDisplayLanguage(pair, ["en-GB"], "en")).toBe(pair);
    expect(preferDisplayLanguage(pair, ["zh-CN"], "ja").sourceLanguage).toBe("");
  });

  it("fills the open side without moving the other, unless both would match", () => {
    const open = preferDisplayLanguage(pair, ["zh-CN"]);
    expect(applyLanguageSelection(open, "source", "ja-JP")).toEqual({
      sourceLanguage: "ja-JP",
      targetLanguage: "zh-CN",
    });
    expect(applyLanguageSelection(open, "target", "fr-FR")).toEqual({
      sourceLanguage: "",
      targetLanguage: "fr-FR",
    });
    expect(applyLanguageSelection(open, "source", "zh-CN").targetLanguage).toBe("en-US");
  });

  it("skips display languages held back from the target pickers", () => {
    expect(preferDisplayLanguage(pair, ["kk-KZ", "mn-MN", "ja-JP"])).toMatchObject({
      targetLanguage: "ja-JP",
    });
    expect(preferDisplayLanguage(pair, ["kk-KZ"]).targetLanguage).toBe("zh-CN");
  });

  it("keeps the translation language when no display language is offered", () => {
    expect(preferDisplayLanguage(pair, ["xx-YY"]).targetLanguage).toBe("zh-CN");
  });
});
