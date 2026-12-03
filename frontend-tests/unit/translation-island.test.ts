import { describe, expect, it } from "vitest";
import { TranslationIsland } from "../../src/scripts/translation-island";
import { islandTiming, springCurve } from "../../src/scripts/island-motion";
const session = {
  sessionId: 1,
  sourceLanguage: "ja-JP",
  targetLanguage: "zh-CN",
  requestId: "one",
};
const line = (captureId: number, totalMs: number, sessionId = 1) => ({
  captureId,
  totalMs,
  sessionId,
  displayState: "translated",
});

function preparing() {
  const island = new TranslationIsland();
  island.visibility(true);
  island.prepare("one", 100);
  return island;
}
function started() {
  const island = preparing();
  island.start(session);
  return island;
}
describe("translation island", () => {
  it("shows elapsed time until Rust hides the cancelled preparation", () => {
    const island = preparing();
    expect(island.view(3099, true)).toMatchObject({
      kind: "preparing",
      seconds: undefined,
      nextTick: 1,
    });
    expect(island.view(7399)).toMatchObject({ seconds: 7, nextTick: 701 });
    expect(island.view(7501).kind).toBe("preparing");
    island.visibility(false);
    island.fail("one", "late");
    island.start(session);
    expect(island.view(7502).kind).toBe("hidden");
  });
  it("a direct start replaces a pending notice while a stale prepared start cannot", () => {
    const island = preparing();
    island.start({ ...session, requestId: "stale" });
    expect(island.view(0).kind).toBe("preparing");
    island.start({ ...session, requestId: null });
    expect(island.view(0).kind).toBe("waiting");
    expect(island.translation(line(1, 500), 0)).toBe(true);
  });
  it("shows only the matching native failure until Exit", () => {
    const island = preparing();
    island.fail("stale", "wrong");
    expect(island.view(4000).kind).toBe("preparing");
    island.fail("one", "Model unavailable");
    expect(island.view(4000, true)).toEqual({
      kind: "failed",
      requestId: "one",
      message: "Model unavailable",
    });
    island.visibility(false);
    expect(island.view(4001).kind).toBe("hidden");
  });
  it("shows the pair for 2.4s once, then folds controls when the frame fades", () => {
    const island = started();
    expect(island.view(0, true).kind).toBe("waiting");
    island.translation(line(1, 630), 50);
    island.translation(line(2, 850), 2200);
    expect(island.view(2449, true)).toEqual({
      kind: "started",
      source: "ja-JP",
      target: "zh-CN",
      nextTick: 1,
    });
    expect(island.view(2450)).toEqual({ kind: "controls", latency: 740 });
    expect(island.view(2500, true).kind).toBe("hidden");
    expect(island.view(2600).kind).toBe("controls");
    island.activity({ sessionId: 1, captureId: 3, state: "waiting" });
    island.translation(line(3, 500), 2800);
    expect(island.view(3000, true).kind).toBe("waiting");
    island.activity({ sessionId: 1, captureId: 4, state: "active" });
    expect(island.view(3001).kind).toBe("controls");
  });
  it("uses only the latest five translated lines and retires old session ids", () => {
    const island = started();
    [50, 100, 800, 500, 900, 1000].forEach((ms, i) => island.translation(line(i, ms), i));
    expect(island.view(4000)).toMatchObject({ latency: 800 });
    expect(island.translation(line(5, 0), 8)).toBe(false);
    island.visibility(false);
    expect(island.translation(line(6, 10), 9)).toBe(false);
    island.visibility(true);
    island.start({ ...session, requestId: undefined, sessionId: 2 });
    island.start(session);
    expect(island.translation(line(200, 20), 10)).toBe(false);
    island.interrupt(1);
    island.activity({ sessionId: 1, captureId: 500, state: "active" });
    expect(island.view(4001)).toEqual({ kind: "waiting" });
    island.translation(line(0, 1500, 2), 20);
    expect(island.view(4002)).toEqual({ kind: "controls", latency: 1500 });
  });
  it("clears capture errors on fresh activity, engine failures on translation, terminal failures only on exit", () => {
    const island = started();
    island.activity({ sessionId: 1, captureId: 4, state: "active" });
    island.capture(true);
    island.activity({ sessionId: 1, captureId: 3, state: "active" });
    expect(island.view(0).kind).toBe("interrupted");
    island.activity({ sessionId: 1, captureId: 5, state: "waiting" });
    island.translation(
      {
        ...line(1, 0),
        displayState: "temporarilyUnavailable",
        warnings: ["local_engine: engine_recovery_failed"],
      },
      1,
    );
    expect(island.view(2, true).kind).toBe("engineStopped");
    island.translation(line(2, 600), 4);
    expect(island.view(5).kind).toBe("waiting");
    island.interrupt(1);
    island.activity({ sessionId: 1, captureId: 6, state: "active" });
    island.translation(line(3, 700), 6);
    expect(island.view(7, true).kind).toBe("interrupted");
  });
});
it("samples a damped spring with strictly increasing times and a settled endpoint", () => {
  const { easing, duration } = springCurve();
  const points = [...easing.matchAll(/([\d.-]+) ([\d.]+)%/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
  expect(points[0]).toEqual([0, 0]);
  expect(points.at(-1)).toEqual([1, 100]);
  expect(points.some(([v]) => v > 1)).toBe(true);
  expect(points.slice(1).every(([, t], i) => t > points[i][1])).toBe(true);
  expect(duration).toBeGreaterThan(300);
  expect(islandTiming(false, false)).toEqual({ easing, duration });
  expect(islandTiming(false, true).duration).toBe(260);
  for (const collapse of [true, false]) expect(islandTiming(true, collapse).duration).toBe(0);
});
