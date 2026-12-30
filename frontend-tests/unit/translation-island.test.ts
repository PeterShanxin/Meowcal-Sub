import { describe, expect, it, vi } from "vitest";
import { TranslationIsland } from "../../src/scripts/translation-island";
import { islandTiming, springCurve } from "../../src/scripts/island-motion";
const session = {
  sessionId: 1,
  sourceLanguage: "ja-JP",
  targetLanguage: "zh-CN",
  requestId: "one",
  ocrEngine: "ppOcrV6" as const,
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
// The language pair from this start has already finished showing by time 0.
function started() {
  const island = preparing();
  island.start(session, -2400);
  return island;
}
describe("translation island", () => {
  it("delays recovery once, then clears on readiness or a translated line", () => {
    vi.useFakeTimers();
    try {
      const island = started();
      const render = vi.fn();
      const recovering = { sessionId: 1, state: "engine_recovering" } as const;
      island.engine(recovering, render);
      vi.advanceTimersByTime(999);
      expect(island.view(999).kind).toBe("waiting");
      island.engine(recovering, render);
      vi.advanceTimersByTime(1);
      expect(island.view(1000, true).kind).toBe("recovering");
      expect(render).toHaveBeenCalledTimes(1);
      island.engine({ sessionId: 1, state: "ready" }, render);
      expect(island.view(1001).kind).toBe("waiting");
      island.engine(recovering, render);
      vi.advanceTimersByTime(1000);
      island.translation(line(1, 400));
      expect(island.view(2001).kind).toBe("controls");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the stopped notice until a retry is long enough to show", () => {
    vi.useFakeTimers();
    try {
      const island = started();
      const render = vi.fn();
      island.engine({ sessionId: 1, state: "engine_recovery_failed" }, render);
      island.engine({ sessionId: 1, state: "engine_recovering" }, render);
      vi.advanceTimersByTime(999);
      expect(island.view(999).kind).toBe("engineStopped");
      vi.advanceTimersByTime(1);
      expect(island.view(1000, true).kind).toBe("recovering");
      island.engine({ sessionId: 1, state: "ready" }, render);
      expect(island.view(1001).kind).toBe("waiting");
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a blip and ignores recovery from a replaced session", () => {
    vi.useFakeTimers();
    try {
      const island = started();
      const render = vi.fn();
      const recovering = { sessionId: 1, state: "engine_recovering" } as const;
      island.engine(recovering, render);
      vi.advanceTimersByTime(500);
      island.engine({ sessionId: 1, state: "ready" }, render);
      vi.advanceTimersByTime(1000);
      expect(island.view(1500).kind).toBe("waiting");
      island.engine(recovering, render);
      island.replace({ ...session, sessionId: 2 });
      island.engine(recovering, render);
      vi.advanceTimersByTime(1000);
      expect(render).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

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
    island.start(session, 7501);
    expect(island.view(7502).kind).toBe("hidden");
  });
  it("keeps the replacement session visible when an old preparation arrives", () => {
    const island = started();
    island.replace({ ...session, sessionId: 2 });
    island.prepare("one", 1);
    island.fail("one", "late");
    expect(island.view(2).kind).toBe("waiting");
  });

  it("a direct start replaces a pending notice while a stale prepared start cannot", () => {
    const island = preparing();
    island.start({ ...session, requestId: "stale" }, 0);
    expect(island.view(0).kind).toBe("preparing");
    island.start({ ...session, requestId: null }, 0);
    expect(island.view(0).kind).toBe("started");
    expect(island.translation(line(1, 500))).toBe(true);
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
  it("shows the pair for 2.4s from the session start, then waits for the first line", () => {
    const island = preparing();
    island.start(session, 1000);
    expect(island.view(1000, true)).toEqual({
      kind: "started",
      source: "ja-JP",
      target: "zh-CN",
      nextTick: 2400,
    });
    expect(island.view(3399, true)).toMatchObject({ kind: "started", nextTick: 1 });
    expect(island.view(3400).kind).toBe("waiting");
    island.translation(line(1, 630));
    expect(island.view(5001)).toMatchObject({ kind: "controls", latency: 630 });
  });
  it("keeps the pair when the first line arrives early, then folds controls when the frame fades", () => {
    const island = preparing();
    island.start(session, 0);
    island.translation(line(1, 630));
    island.translation(line(2, 850));
    expect(island.view(2399, true)).toMatchObject({ kind: "started", nextTick: 1 });
    expect(island.view(2400)).toMatchObject({ kind: "controls", latency: 740 });
    expect(island.view(2500, true).kind).toBe("hidden");
    expect(island.view(2600).kind).toBe("controls");
    island.activity({ sessionId: 1, captureId: 3, state: "waiting" });
    island.translation(line(3, 500));
    expect(island.view(3000, true).kind).toBe("waiting");
    island.activity({ sessionId: 1, captureId: 4, state: "active" });
    expect(island.view(3001).kind).toBe("controls");
  });
  it("keeps only the last queued pick, clears old lines and discards stale status", async () => {
    const island = started();
    island.translation(line(1, 1400));
    island.openPicker(0);
    expect(island.view(0).kind).toBe("picker");
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const calls: number[] = [];
    const choose = (targetLanguage: string) =>
      island.choose(
        { sourceLanguage: "ja-JP", targetLanguage },
        async (id, pair) => {
          calls.push(id);
          await waiting;
          return { ...session, ...pair, sessionId: id + 1 };
        },
        (session) => island.replace(session),
        () => {},
      );
    const first = choose("fr-FR");
    await choose("de-DE");
    await choose("es-ES");
    expect(calls).toEqual([1]);
    release();
    await first;
    expect(calls).toEqual([1, 2]);
    expect(island.view(0).kind).toBe("picker");
    island.closePanel();
    expect(island.view(0)).toMatchObject({ kind: "controls", target: "es-ES", latency: undefined });
    expect(island.takeFlash()).toBe(true);
    expect(island.takeFlash()).toBe(false);
    expect(island.translation(line(99, 5000, 1))).toBe(false);
    island.capture(true, 1);
    island.translation(line(1, 280, 3));
    expect(island.view(0)).toMatchObject({ kind: "controls", latency: 280 });
  });

  it("keeps a rejected pick out of the confirmed pair and ignores a reply after Stop", async () => {
    const island = started();
    island.translation(line(1, 800));
    island.openPicker(0);
    const pair = { sourceLanguage: "ko-KR", targetLanguage: "zh-CN" };
    await island.choose(
      pair,
      async () => {
        throw new Error("OCR unavailable");
      },
      () => {},
      () => {},
    );
    expect(island.changeError).toBe("OCR unavailable");
    expect(island.pair()?.sourceLanguage).toBe("ja-JP");
    const choose = island.choose(
      pair,
      async () => ({ ...session, ...pair, sessionId: 9 }),
      () => {
        throw Error("late commit");
      },
      () => {},
    );
    island.visibility(false);
    await choose;
    expect(island.view(0).kind).toBe("hidden");
    expect(island.takeFlash()).toBe(false);
  });
  it("keeps waiting activity that arrived while the picker was open", () => {
    const island = started();
    island.translation(line(1, 100));
    island.openPicker(0);
    island.activity({ sessionId: 1, captureId: 2, state: "waiting" });
    island.closePanel();
    expect(island.view(0).kind).toBe("waiting");
    island.activity({ sessionId: 1, captureId: 3, state: "active" });
    expect(island.view(0).kind).toBe("controls");
  });

  it("opens subtitle style from the gear in place, and the fading frame closes it", () => {
    const island = preparing();
    island.openStyle(0);
    expect(island.view(0).kind).toBe("preparing");
    island.start(session, 0);
    island.openStyle(0);
    expect(island.view(0)).toEqual({ kind: "style" });
    island.closePanel();
    expect(island.view(0).kind).toBe("started");
    island.translation(line(1, 100));
    island.openStyle(3000);
    island.frameFade(true);
    expect(island.view(3000, true).kind).toBe("hidden");
    island.frameFade(false);
    expect(island.view(3000).kind).toBe("controls");
  });
  it("uses only the latest five translated lines and retires old session ids", () => {
    const island = started();
    [50, 100, 800, 500, 900, 1000].forEach((ms, i) => island.translation(line(i, ms)));
    expect(island.view(4000)).toMatchObject({ latency: 800 });
    expect(island.translation(line(5, 0))).toBe(false);
    island.visibility(false);
    expect(island.translation(line(6, 10))).toBe(false);
    island.visibility(true);
    island.start({ ...session, requestId: undefined, sessionId: 2 }, 0);
    island.start(session, 0);
    expect(island.translation(line(200, 20))).toBe(false);
    island.interrupt(1);
    island.activity({ sessionId: 1, captureId: 500, state: "active" });
    expect(island.view(4001)).toMatchObject({ kind: "waiting", source: "ja-JP", target: "zh-CN" });
    island.translation(line(0, 1500, 2));
    expect(island.view(4002)).toMatchObject({ kind: "controls", latency: 1500 });
  });
  it("clears capture errors on fresh activity, engine failures on translation, terminal failures only on exit", () => {
    const island = started();
    island.activity({ sessionId: 1, captureId: 4, state: "active" });
    island.capture(true);
    island.activity({ sessionId: 1, captureId: 3, state: "active" });
    expect(island.view(0).kind).toBe("interrupted");
    island.activity({ sessionId: 1, captureId: 5, state: "waiting" });
    island.translation({
      ...line(1, 0),
      displayState: "temporarilyUnavailable",
      warnings: ["local_engine: engine_recovery_failed"],
    });
    expect(island.view(2, true).kind).toBe("engineStopped");
    island.translation(line(2, 600));
    expect(island.view(5).kind).toBe("waiting");
    island.interrupt(1);
    island.activity({ sessionId: 1, captureId: 6, state: "active" });
    island.translation(line(3, 700));
    expect(island.view(7, true).kind).toBe("interrupted");
  });
  // Issue #605: slow lines are shown in full, and the island says why they lag.
  it("turns into a slow notice after two slow lines in the last five, and back", () => {
    const island = started();
    const slowLine = (captureId: number) => ({ ...line(captureId, 6200), slow: true });
    island.translation(slowLine(1));
    expect(island.view(0).kind).toBe("controls");
    island.translation({ sessionId: 1, captureId: 2, displayState: "engineSlow" });
    expect(island.view(0)).toEqual({
      kind: "slow",
      source: "ja-JP",
      target: "zh-CN",
      latency: 6200,
      acceleration: undefined,
      compact: false,
    });
    expect(island.view(0, true)).toMatchObject({ kind: "slow", compact: true });
    island.openStyle(0);
    expect(island.view(0).kind).toBe("style");
    island.closePanel();
    island.openPicker(0);
    expect(island.view(0).kind).toBe("picker");
    island.closePanel();
    for (const captureId of [3, 4, 5]) island.translation(line(captureId, 900));
    expect(island.view(0).kind).toBe("slow");
    island.translation(line(6, 900));
    expect(island.view(0).kind).toBe("controls");
    expect(island.view(0, true).kind).toBe("hidden");
  });
  it("shows the slow notice when the first lines all time out", () => {
    const island = started();
    for (const captureId of [1, 2])
      island.translation({ sessionId: 1, captureId, displayState: "engineSlow" });
    expect(island.view(0)).toMatchObject({ kind: "slow", latency: undefined });
  });
  it("forgets slow lines when the languages change", () => {
    const island = started();
    island.translation({ ...line(1, 6000), slow: true });
    island.translation({ ...line(2, 6000), slow: true });
    expect(island.view(0).kind).toBe("slow");
    island.replace({ ...session, sessionId: 2, targetLanguage: "en-US" });
    island.translation({ ...line(3, 800, 2) });
    expect(island.view(0).kind).toBe("controls");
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

describe("area suggestions and empty states", () => {
  const quiet = { kind: "quietArea", id: 3 } as const;
  const area = { id: 3, plate: 3, origin: "drawn", x: 10, y: 20, width: 300, height: 60 } as const;

  it("ignores a question from an earlier session with the same area id", () => {
    const island = started();
    island.areas(1, false, 0, [area]);
    island.replace({ ...session, sessionId: 2 });
    island.suggest(quiet, 1, 1);
    expect(island.view(1).kind).toBe("waiting");
    island.suggest(quiet, 2, 2);
    expect(island.view(2).kind).toBe("suggestion");
  });

  it("offers the subtitles' new place until they return, however long it takes", () => {
    const moved = {
      kind: "movedArea",
      id: 3,
      region: { x: 40, y: 50, width: 300, height: 60 },
      read: true,
    } as const;
    const island = started();
    island.areas(1, false, 0, [area]);
    island.suggest(moved, 1);
    const offer = { kind: "suggestion", suggestion: moved, redrawId: 3, nextTick: undefined };
    expect(island.view(600_000)).toEqual(offer);
    // Text that is no subtitle may still be read in the old area.
    island.activity({ sessionId: 1, captureId: 2, state: "active" });
    expect(island.view(600_001)).toEqual(offer);
    island.translation({ ...line(3, 200), areaId: 3 });
    expect(island.view(600_002).kind).toBe("controls");

    island.suggest(moved, 600_003);
    island.areas(1, false, 600_004, [{ ...area, x: 500 }]);
    expect(island.view(600_004).kind).toBe("controls");
    island.suggest(moved, 600_005);
    island.areas(1, true, 600_006, [{ ...area, x: 500 }]);
    expect(island.view(600_006).kind).toBe("controls");
    island.areas(1, false, 600_007, [{ ...area, x: 500 }]);
    island.suggest(moved, 600_008);
    island.withdrawMoved();
    expect(island.view(600_008).kind).toBe("controls");
  });

  it("clears a quiet question only when its own subtitles return", () => {
    const island = started();
    island.areas(2, false, 0, [area]);
    island.suggest(quiet, 1);
    island.translation({ ...line(2, 200), areaId: 1 });
    expect(island.view(2)).toMatchObject({ kind: "suggestion", redrawId: 3 });
    island.translation({ ...line(3, 200), areaId: 3 });
    expect(island.view(3).kind).toBe("controls");
    island.areas(1, false, 4, [area]);
    island.suggest(quiet, 5);
    island.activity({ sessionId: 1, captureId: 6, state: "active" });
    expect(island.view(6).kind).toBe("controls");
  });

  it("opens subtitle style from the gear while there are no areas", () => {
    for (const autoFind of [true, false]) {
      const island = started();
      island.areas(0, autoFind, 0);
      island.openStyle(4000);
      expect(island.view(4000).kind).toBe("style");
    }
  });

  it("says nothing about areas until their count is known", () => {
    expect(started().view(0).kind).toBe("waiting");
  });

  it("changes the source and target before any area is found", async () => {
    const island = started();
    island.areas(0, true, 0);
    island.openPicker(31_000);
    expect(island.view(31_000).kind).toBe("picker");
    const pair = { sourceLanguage: "en-US", targetLanguage: "fr-FR" };
    const apply = vi.fn(async (id: number, next: typeof pair) => ({
      ...session,
      ...next,
      sessionId: id + 1,
    }));
    await island.choose(pair, apply, (replacement) => island.replace(replacement, 31_000), vi.fn());
    expect(apply).toHaveBeenCalledWith(1, pair);
    island.closePanel();
    expect(island.view(31_000)).toMatchObject({
      kind: "finding",
      source: "en-US",
      target: "fr-FR",
      eager: true,
    });
    expect(island.translation(line(2, 400, 1))).toBe(false);
    island.areas(0, false, 32_000);
    island.openPicker(32_000);
    expect(island.view(32_000).kind).toBe("picker");
    island.closePanel();
    expect(island.view(32_000)).toMatchObject({
      kind: "noAreas",
      source: "en-US",
      target: "fr-FR",
    });
    island.areas(1, true, 33_000);
    expect(island.view(33_000)).toMatchObject({
      kind: "waiting",
      source: "en-US",
      target: "fr-FR",
    });
  });

  it("explains an empty session by whether Meowcal is finding areas", () => {
    const island = started();
    island.areas(0, true, 0);
    expect(island.view(0).kind).toBe("finding");
    // The spinner stops once the search has gone on a while without an area.
    expect(island.view(29_000)).toMatchObject({ eager: true, nextTick: 1000 });
    expect(island.view(30_000)).toMatchObject({
      kind: "finding",
      eager: false,
      nextTick: undefined,
    });
    island.areas(0, false, 0);
    expect(island.view(0).kind).toBe("noAreas");
    island.areas(1, false, 0);
    expect(island.view(0).kind).toBe("waiting");
  });

  it("times uninterrupted finding from the area event and restarts on re-entry", () => {
    const island = started();
    island.areas(0, true, 0);
    expect(island.view(30_000)).toMatchObject({ kind: "finding", eager: false });
    island.areas(0, false, 31_000);
    island.areas(0, true, 60_000);
    expect(island.view(89_000)).toMatchObject({ kind: "finding", eager: true, nextTick: 1000 });
    expect(island.view(90_000)).toMatchObject({ kind: "finding", eager: false });
    island.areas(1, true, 91_000);
    island.areas(0, true, 100_000);
    island.areas(0, true, 110_000);
    expect(island.view(129_999)).toMatchObject({ kind: "finding", eager: true, nextTick: 1 });
    expect(island.view(130_000)).toMatchObject({ kind: "finding", eager: false });
  });

  it("shows a suggestion until it expires", () => {
    const island = started();
    island.suggest(quiet, 100);
    expect(island.view(100)).toMatchObject({
      kind: "suggestion",
      suggestion: quiet,
      nextTick: 12_000,
    });
    expect(island.view(5100)).toMatchObject({ kind: "suggestion", nextTick: 7000 });
    expect(island.view(12_100).kind).toBe("waiting");
  });

  it("shows a suggestion only while a session runs", () => {
    const island = new TranslationIsland();
    island.visibility(true);
    island.suggest(quiet, 0);
    expect(island.view(0).kind).toBe("hidden");
    const running = started();
    running.interrupt(1);
    running.suggest(quiet, 0);
    expect(running.view(0).kind).toBe("interrupted");
    running.dismissSuggestion();
  });

  it("puts a suggestion above the empty-area face but not above the language pair", () => {
    const island = new TranslationIsland();
    island.visibility(true);
    island.start(session, 0);
    island.areas(0, true, 0);
    island.suggest({ kind: "repeatedDelete", region: { x: 1, y: 2, width: 3, height: 4 } }, 0);
    expect(island.view(0).kind).toBe("started");
    expect(island.view(2400).kind).toBe("suggestion");
  });

  it("drops a suggestion when dismissed or when the island is hidden", () => {
    const island = started();
    island.suggest(quiet, 0);
    island.dismissSuggestion();
    expect(island.view(0).kind).toBe("waiting");
    island.suggest(quiet, 0);
    island.visibility(false);
    island.visibility(true);
    island.start({ ...session, sessionId: 2 }, -2400);
    expect(island.view(0).kind).toBe("waiting");
  });

  it("drops a quiet-area suggestion once no area is left", () => {
    const island = started();
    island.suggest(quiet, 0);
    island.areas(2, false, 0);
    expect(island.view(0).kind).toBe("suggestion");
    island.areas(0, false, 0);
    expect(island.view(0).kind).toBe("noAreas");
  });
});
