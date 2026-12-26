import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyLine,
  applyPackLine,
  failRows,
  formatBytes,
  preferDisplayLanguage,
  progressText,
  engineItems,
  finishRequired,
  installItems,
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

  it("works through the downloads, then the speed test, then the chosen readers", () => {
    const readers = readerItems("eslav", new Map());
    const items = installItems([...engineItems(shipped), ...readers]);
    expect(items.map(({ id }) => id)).toEqual(["runtime", "model", "speed", "reader:eslav"]);
    expect(totalBytes(items)).toBe(1_140_968_139);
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
  const order = ["runtime", "model", "acceleration", "speed"] as const;
  const items = order.map((id) => ({ id, name: "", detail: "", bytes: 0 }));
  const waiting = (): Record<string, ItemProgress> => ({
    runtime: { state: "waiting" },
    model: { state: "waiting" },
    acceleration: { state: "waiting" },
    speed: { state: "waiting" },
  });

  it("completes earlier items when a later one starts, and only those", () => {
    const rows = applyLine(waiting(), order, "Model: 5%")!;
    expect(rows.runtime.state).toBe("done");
    expect(rows.model).toMatchObject({ state: "active", transfer: { percent: 5 } });
    expect(rows.acceleration.state).toBe("waiting");
  });

  it("shows how much of the model has arrived, and leaves the step to the bar above", () => {
    let rows = applyLine(waiting(), order, "Model: 40% (ETA: 90s) [bytes:453300000]")!;
    const text = () => progressText(rows.model, 1_133_080_512);
    expect(text()).toBe("453.3 of 1133.1 MB · About 2 min left");
    rows = applyLine(rows, order, "Model download waiting for data.")!;
    expect(rows.model.transfer?.percent).toBe(40);
    expect(text()).toBe("453.3 of 1133.1 MB");
    for (const line of [
      "Verifying the HY-MT model...",
      "Warming up and checking a sample translation...",
    ]) {
      rows = applyLine(rows, order, line)!;
      expect(rows.model.state).toBe("active");
      expect(text()).toBe("");
    }
  });

  it("gives the speed test its own row after every download", () => {
    let rows = applyLine(waiting(), order, "Acceleration 2/2: 100%")!;
    rows = applyLine(rows, order, "Checking Automatic translation performance...")!;
    expect(rows.acceleration.state).toBe("done");
    expect(progressText(rows.speed)).toBe("");
    rows = applyLine(rows, order, "Automatic trial: 2/3")!;
    expect(progressText(rows.speed)).toMatch(/^Testing option 2 of 3\./);
    rows = applyLine(rows, order, "Automatic trial: 1/1")!;
    expect(progressText(rows.speed)).toBe("");
  });

  it("skips a completed transfer when Core still needs the acceleration files", () => {
    const rows = applyLine(waiting(), order, "Acceleration 2/2: 100%")!;
    expect(finishRequired(rows, items, 45_000_000).acceleration.state).toBe("skipped");
  });

  it("keeps reused acceleration pending until the retry confirms it needs no download", () => {
    const previous = applyLine(
      waiting(),
      order,
      "The existing translation runtime is ready; Snapdragon acceleration is unavailable.",
    )!;
    const rows = applyLine(previous, order, "Local Translation Engine verified.")!;
    const testing = applyLine(rows, order, "Automatic trial: 1/2")!;
    expect(testing.acceleration.state).not.toBe("skipped");
    expect(finishRequired(testing, items, 0).acceleration.state).toBe("done");
  });

  it("does not finish acceleration when the last file is only 99 percent complete", () => {
    const rows = applyLine(waiting(), order, "Acceleration 2/2: 99%")!;
    expect(finishRequired(rows, items, 45_000_000).acceleration.state).toBe("skipped");
    expect(rows.acceleration.transfer?.percent).toBe(99);
  });

  it("does not finish an incomplete acceleration download when the speed test starts", () => {
    const rows = applyLine(waiting(), order, "Acceleration 2/2: 99%")!;
    const testing = applyLine(rows, order, "Automatic trial: 1/2")!;
    expect(testing.acceleration.state).toBe("skipped");
  });

  it("does not call work done that Core left out", () => {
    let rows = applyLine(waiting(), order, "Local Translation Engine verified.")!;
    rows = finishRequired(rows, items, null);
    expect(order.map((id) => rows[id].state)).toEqual(["done", "done", "skipped", "skipped"]);
    rows = finishRequired(applyLine(waiting(), order, "Acceleration 1/2: 90%")!, items, 45_000_000);
    expect(rows.acceleration.state).toBe("skipped");
    rows = finishRequired(applyLine(waiting(), order, "Acceleration 2/2: 100%")!, items, 0);
    expect(rows.acceleration.state).toBe("done");
  });

  it("shows which file of several arrives, and a percent when the size is unknown", () => {
    const rows = applyLine(waiting(), order, "Acceleration 1/2: 50% (ETA: 9s)")!;
    expect(progressText(rows.acceleration, 113_000_000)).toBe("File 1 of 2: 50%");
    expect(progressText(applyLine(waiting(), order, "Runtime: 35%")!.runtime)).toBe("35%");
  });

  it("blames one row when a retry fails before it reaches the row that had failed", () => {
    // Setup marks the row it goes on with, and Core then starts from the first check.
    const stopped = { ...waiting(), runtime: { state: "done" }, model: { state: "active" } };
    const rows = applyLine(
      stopped as Record<string, ItemProgress>,
      order,
      "Checking Windows, memory, and storage...",
    )!;
    const failed = failRows(rows, false);
    expect(failed.runtime.state).toBe("failed");
    expect(Object.values(failed).filter(({ state }) => state === "active")).toEqual([]);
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
    const testing = applyLine(rows, order, "Automatic trial: 1/2")!;
    expect(finishRequired(testing, items, 0).acceleration).toEqual(rows.acceleration);
  });

  it("fails the row that was active when a download stops", () => {
    const rows = applyLine(waiting(), order, "Model: 34%")!;
    const failed = failRows(rows, false);
    expect(failed.model).toMatchObject({ state: "failed", transfer: { percent: 34 } });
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
    expect(progressText(row, 9_400_000)).toBe("");
    row = applyPackLine(row, "Recognition pack: 50% (ETA: 12s)")!;
    expect(progressText(row, 9_400_000)).toBe("4.7 of 9.4 MB · About 12 sec left");
    row = applyPackLine(row, "Recognition pack download reconnecting.")!;
    expect(row.transfer?.percent).toBe(50);
    expect(progressText(row, 9_400_000)).toBe("4.7 of 9.4 MB");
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
