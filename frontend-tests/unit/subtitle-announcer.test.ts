import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupSubtitleAnnouncer } from "../../src/scripts/subtitle-announcer";

/** The live region: `spoken` is every line that was added, `now` what it holds. */
function liveRegion() {
  const spoken: string[] = [];
  let children: { textContent: string }[] = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const element = {
        textContent: "",
        remove: () => (children = children.filter((child) => child !== element)),
      };
      return element;
    },
  });
  const region = {
    append(child: { textContent: string }) {
      children.push(child);
      spoken.push(child.textContent);
    },
  };
  return {
    announcer: setupSubtitleAnnouncer(region as unknown as HTMLElement),
    spoken,
    now: () => children.map((child) => child.textContent),
  };
}

describe("subtitle announcer", () => {
  let live: ReturnType<typeof liveRegion>;
  const show = (cueId: number, original: string, translated: string, area = 1, sessionId = 1) =>
    live.announcer.line(area, { sessionId, cueId, original, translated }, "en-US");
  const clear = (area = 1) => live.announcer.line(area, { translated: "" }, "");

  beforeEach(() => {
    live = liveRegion();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("speaks each new line and holds only the one on screen", () => {
    show(1, "行こう", "Let's go.");
    show(2, "待って", "Wait.");
    expect(live.spoken).toEqual(["Let's go.", "Wait."]);
    expect(live.now()).toEqual(["Wait."]);
  });

  it("stays quiet when the line on screen is translated or read again", () => {
    show(1, "行こう。", "Let's go.");
    show(1, "行こう。", "We should go.");
    show(2, "行 こう", "Off we go.");
    show(3, "行こラ", "Off we go.");
    expect(live.spoken).toEqual(["Let's go."]);
  });

  it("speaks a line again after it left the screen, but not a late retry of it", () => {
    show(1, "やめろ", "Stop!");
    clear();
    expect(live.now()).toEqual([]);
    show(1, "やめろ", "Stop it!");
    expect(live.spoken).toEqual(["Stop!"]);
    clear();
    show(2, "やめろ", "Stop!");
    expect(live.spoken).toEqual(["Stop!", "Stop!"]);
  });

  it("speaks a line that grew as a whole, never a piece of a word", () => {
    show(1, "行ける", "I can");
    show(2, "行けるわけない", "I can't go.");
    expect(live.spoken).toEqual(["I can", "I can't go."]);
  });

  it("keeps the lines of two areas and of two sessions apart", () => {
    show(1, "駅", "Station");
    show(1, "駅", "Station", 2);
    expect(live.now()).toEqual(["Station", "Station"]);
    show(1, "駅", "Station", 1, 2);
    expect(live.spoken).toHaveLength(3);
    live.announcer.keep([]);
    expect(live.now()).toEqual([]);
  });

  it("drops the line of a removed area and keeps the others", () => {
    show(1, "駅", "Station");
    show(1, "空", "Sky", 2);
    live.announcer.keep([2]);
    expect(live.now()).toEqual(["Sky"]);
    show(1, "空", "Sky", 2);
    expect(live.spoken).toEqual(["Station", "Sky"]);
  });
});
