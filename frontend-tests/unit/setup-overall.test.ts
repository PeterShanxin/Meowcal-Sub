import { describe, expect, it } from "vitest";
import { confirmUiLanguage } from "../../src/i18n";
import { coreStep } from "../../src/ui/setup-lines";
import { advance, notStarted, overallText } from "../../src/ui/setup-overall";
import type { SetupItem } from "../../src/ui/setup-plan";

const item = (id: SetupItem["id"], bytes = 0): SetupItem => ({ id, name: id, detail: "", bytes });
const items = [
  item("runtime"),
  item("model", 1_133_080_512),
  item("acceleration", 112_588_240),
  item("speed"),
  item("reader:korean", 13_000_000),
];

/** The bar after each line, as `Setup` moves it. */
function play(lines: string[], from = notStarted, list = items) {
  let overall = from;
  return lines.map((line) => {
    const step = coreStep(line);
    if (step) overall = advance(overall, list, step);
    return overall;
  });
}

const install = [
  "Checking Windows, memory, and storage...",
  "Preparing the bundled translation runtime...",
  "Translation runtime verified.",
  "Downloading Tencent HY-MT (about 1.1 GB)...",
  "Model: 1% (ETA: 200s) [bytes:11330805]",
  "Model: 60% (ETA: 80s) [bytes:679848307]",
  "Model download waiting for data.",
  "Model: 100% [bytes:1133080512]",
  "Verifying the HY-MT model...",
  "Warming up and checking a sample translation...",
  "Local Translation Engine verified.",
  "Downloading the optional Snapdragon translation runtime...",
  "Acceleration 1/2: 50% (ETA: 9s)",
  "Acceleration 2/2: 100%",
  "Checking Automatic translation performance...",
  "Automatic trial: 1/3",
  "Automatic trial: 3/3",
  "Automatic: starting",
];

describe("a Core install line", () => {
  it.each([
    ["Runtime: 35%", "runtime", "runtime", 0.35],
    ["Translation runtime verified.", "runtime", "runtime", 1],
    ["Downloading Tencent HY-MT (about 1.1 GB)...", "model", "model", undefined],
    ["Model: 42% (ETA: 168s)", "model", "model", 0.42],
    ["Model download reconnecting.", "model", "model", undefined],
    ["HY-MT model already downloaded.", "verify", "model", 1],
    ["Verifying the HY-MT model...", "verify", "model", undefined],
    ["Warming up and checking a sample translation...", "try", "model", undefined],
    ["Acceleration 2/4: 50% (ETA: 9s)", "acceleration", "acceleration", 0.38],
    ["Checking Automatic translation performance...", "speed", "speed", undefined],
    ["Automatic trial: 2/3", "speed", "speed", 1 / 3],
  ])("%s belongs to %s on the %s row", (line, phase, row, part) => {
    expect(coreStep(line)).toMatchObject({ phase, item: row });
    expect(coreStep(line)?.part).toBe(part);
  });

  it("names the file of several, and gives a time left only for the last one", () => {
    expect(coreStep("Acceleration 1/2: 50% (ETA: 9s)")?.transfer).toEqual({
      percent: 25,
      file: { part: 1, total: 2, percent: 50 },
    });
    expect(coreStep("Acceleration 2/2: 50% (ETA: 9s)")?.transfer).toEqual({
      percent: 75,
      file: { part: 2, total: 2, percent: 50 },
      etaSeconds: 9,
    });
  });

  it("is ignored when nobody knows it", () => {
    expect(coreStep("CORE_INSTALL_BYTES: 1024")).toBeNull();
    // Core also sends it when it measured nothing.
    expect(coreStep("Automatic: starting")).toBeNull();
    expect(coreStep("constructor download reconnecting.")).toBeNull();
  });
});

describe("the bar of the whole install", () => {
  it("only moves forward, and is not full while Setup still works", () => {
    const seen = play(install);
    seen.push(advance(seen.at(-1)!, items, { phase: "reader:korean", part: 1 }));
    seen.push(advance(seen.at(-1)!, items, { phase: "finish" }));
    seen.push(advance(seen.at(-1)!, items, { phase: "finish", part: 1 }));
    const percents = seen.map(({ percent }) => percent);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(new Set(percents).size).toBeGreaterThan(9);
    expect(percents.at(-1)).toBe(99);
  });

  it("leaves room for the work after a complete model download", () => {
    const [downloaded] = play(["Model: 100%"], notStarted, [
      item("runtime"),
      item("model", 1_133_080_512),
      item("speed"),
    ]);
    expect(downloaded).toEqual({ phase: "model", percent: 73 });
  });

  it("goes on from where it stopped after a failure, unless the file starts again", () => {
    const stopped = play(["Model: 60%"])[0];
    const again = play(install.slice(0, 4), stopped);
    expect(again.every(({ percent }) => percent === stopped.percent)).toBe(true);
    expect(play(["Model: 2%"], stopped)[0].percent).toBeLessThan(10);
  });

  it("names a step that the plan does not have, and stays where it is", () => {
    const list = items.filter(({ id }) => id !== "acceleration");
    const [before, after] = play(["Model: 60%", "Acceleration 1/2: 50%"], notStarted, list);
    expect(after.percent).toBe(before.percent);
    expect(overallText(after)).toBe("Downloading acceleration…");
  });

  it("says that a download waits until its data comes again", () => {
    const [, stalled, again] = play([
      "Model: 60%",
      "Model download waiting for data.",
      "Model: 61%",
    ]);
    expect(stalled.percent).toBe(play(["Model: 60%"])[0].percent);
    expect(overallText(stalled)).toBe("Waiting for download data…");
    expect(overallText(again)).toBe("Downloading the AI translation model…");
  });

  it("says what happens now, in the language of the app", () => {
    const texts = () => [notStarted, ...play(install)].map(overallText);
    expect(new Set(texts()).size).toBe(8);
    expect(overallText({ phase: "reader:korean", percent: 90 })).toBe(
      "Downloading subtitle reader…",
    );
    expect(overallText({ phase: "finish", percent: 95 })).toBe("Running final checks…");
    confirmUiLanguage("zh-CN");
    expect(texts().join("")).not.toMatch(/[a-z]{4}/);
    confirmUiLanguage("en");
  });
});
