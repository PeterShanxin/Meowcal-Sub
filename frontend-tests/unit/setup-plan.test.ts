import { describe, expect, it } from "vitest";
import {
  applyLine,
  applyPackLine,
  formatBytes,
  itemProgress,
  preferDisplayLanguage,
  progressText,
  setupItems,
  stepsFor,
  totalBytes,
  type CoreDownloads,
  type ItemProgress,
} from "../../src/ui/setup-plan";
import type { PackOffer } from "../../src/ui/recognition";

const shipped: CoreDownloads = {
  modelBytes: 1_133_080_512,
  runtimeBundled: true,
  runtimeBytes: null,
  verified: false,
  accelerationBytes: null,
};
const pack: PackOffer = {
  kind: "pack",
  id: "eslav",
  installed: false,
  size: 9_400_000,
  modes: ["automatic"],
};
const noReader = { language: "English", ready: true };

describe("setup plan", () => {
  it("shows only the finish screen to an existing installation", () => {
    expect(stepsFor(true)).toEqual(["ready"]);
    expect(stepsFor(false)).toEqual(["welcome", "languages", "downloads", "install", "ready"]);
  });

  it("lists the bundled runtime as included and the model at its exact size", () => {
    const items = setupItems(shipped, noReader);
    expect(items.map((item) => [item.id, item.bytes, item.approximate ?? false])).toEqual([
      ["runtime", 0, false],
      ["model", 1_133_080_512, false],
    ]);
    expect(items[0].detail).toBe("Included with the app");
  });

  it("lists a downloaded runtime with its size", () => {
    const items = setupItems(
      { ...shipped, runtimeBundled: false, runtimeBytes: 21_000_000 },
      noReader,
    );
    expect(items[0]).toMatchObject({ id: "runtime", bytes: 21_000_000 });
  });

  it("adds Snapdragon acceleration only where Core would download it", () => {
    expect(setupItems({ ...shipped, accelerationBytes: 0 }, noReader)).toHaveLength(2);
    const items = setupItems({ ...shipped, accelerationBytes: 113_000_000 }, noReader);
    expect(items[2]).toMatchObject({ id: "acceleration", bytes: 113_000_000, required: true });
  });

  it("falls back to the model's known size when Core cannot report sizes", () => {
    const [, model] = setupItems(null, noReader);
    expect(model).toMatchObject({ bytes: 1_133_080_512, approximate: true });
  });

  it("offers a missing reader pack as optional and leaves out a ready one", () => {
    expect(setupItems(shipped, { language: "Russian", ready: true, pack })).toHaveLength(2);
    const items = setupItems(shipped, { language: "Russian", ready: false, pack });
    expect(items[2]).toMatchObject({
      id: "reader",
      name: "Russian subtitle reader",
      bytes: 9_400_000,
      required: false,
    });
    expect(totalBytes(items, new Set())).toBe(1_142_480_512);
    expect(totalBytes(items, new Set(["reader"]))).toBe(1_133_080_512);
  });

  it.each([
    [1_133_080_512, "1.13 GB"],
    [113_000_000, "113 MB"],
    [9_400_000, "9.4 MB"],
    [512, "1 KB"],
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

  it("translates into the first display language the app can translate into", () => {
    expect(preferDisplayLanguage(pair, ["xx-YY", "ja-JP", "fr-FR"])).toMatchObject({
      sourceLanguage: "en-US",
      targetLanguage: "ja-JP",
    });
  });

  it("keeps the pair when the display language is the subtitle language", () => {
    expect(preferDisplayLanguage(pair, ["en-GB", "ja-JP"])).toBe(pair);
  });

  it("skips display languages held back from the target pickers", () => {
    expect(preferDisplayLanguage(pair, ["kk-KZ", "mn-MN", "ja-JP"])).toMatchObject({
      targetLanguage: "ja-JP",
    });
    expect(preferDisplayLanguage(pair, ["kk-KZ"])).toBe(pair);
  });

  it("keeps the pair when no display language is offered", () => {
    expect(preferDisplayLanguage(pair, ["xx-YY"])).toBe(pair);
  });
});
