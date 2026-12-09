import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAppearance,
  followAppAppearance,
  followSystemTheme,
  installMotionTokens,
  normalizeAppearance,
  resolveTheme,
} from "../../src/ui/theme";

function element() {
  const classes = new Set<string>();
  const properties = new Map<string, string>();
  return {
    dataset: {} as Record<string, string>,
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
    },
    style: { setProperty: (name: string, value: string) => properties.set(name, value) },
    classes,
    properties,
  };
}

let root: ReturnType<typeof element>;
let systemLight = false;
let reducedBySystem = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  vi.useFakeTimers();
  root = element();
  systemLight = false;
  reducedBySystem = false;
  listeners.clear();
  vi.stubGlobal("document", { documentElement: root });
  vi.stubGlobal("window", {
    setTimeout,
    matchMedia: (query: string) => ({
      matches: query.includes("light") ? systemLight : reducedBySystem,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const paint = (target: ReturnType<typeof element>, theme: string, reduceMotion = false) =>
  applyAppearance(target as unknown as HTMLElement, normalizeAppearance({ theme, reduceMotion }));

describe("appearance preferences", () => {
  it("keeps a known theme and falls back to Midnight for anything else", () => {
    expect(normalizeAppearance({ theme: "aurora", reduceMotion: true })).toEqual({
      theme: "aurora",
      reduceMotion: true,
    });
    expect(normalizeAppearance({ theme: "neon", reduceMotion: "yes" })).toEqual({
      theme: "midnight",
      reduceMotion: false,
    });
    expect(normalizeAppearance(undefined)).toEqual({ theme: "midnight", reduceMotion: false });
  });

  it("follows Windows only for the system choice", () => {
    expect(resolveTheme("system", true)).toBe("porcelain");
    expect(resolveTheme("system", false)).toBe("midnight");
    expect(resolveTheme("cinema", true)).toBe("cinema");
  });
});

describe("painting a theme", () => {
  it("paints the first theme at once and fades later changes", () => {
    paint(root, "midnight");
    expect(root.dataset.theme).toBe("midnight");
    expect(root.classes.has("theme-fading")).toBe(false);

    paint(root, "porcelain");
    expect(root.dataset.theme).toBe("porcelain");
    expect(root.classes.has("theme-fading")).toBe(true);
    vi.advanceTimersByTime(360);
    expect(root.classes.has("theme-fading")).toBe(false);
  });

  it("does not fade when motion is reduced by the app or by Windows", () => {
    paint(root, "midnight", true);
    paint(root, "aurora", true);
    expect(root.dataset.reduceMotion).toBe("true");
    expect(root.classes.has("theme-fading")).toBe(false);

    reducedBySystem = true;
    paint(root, "cinema");
    expect(root.dataset.reduceMotion).toBe("false");
    expect(root.classes.has("theme-fading")).toBe(false);
  });

  it("paints only the given element, so the overlay can theme the island alone", () => {
    const island = element();
    paint(island, "porcelain");
    expect(island.dataset.theme).toBe("porcelain");
    expect(root.dataset.theme).toBeUndefined();
  });

  it("repaints a system choice when Windows switches", () => {
    paint(root, "system");
    expect(root.dataset.theme).toBe("midnight");
    const stop = followSystemTheme(() => paint(root, "system"));
    systemLight = true;
    listeners.forEach((listener) => listener());
    expect(root.dataset.theme).toBe("porcelain");
    stop();
    expect(listeners.size).toBe(0);
  });

  it("publishes the island spring to CSS", () => {
    installMotionTokens();
    expect(root.properties.get("--ease-spring")).toMatch(/^linear\(/);
    expect(root.properties.get("--motion-spring")).toMatch(/^\d+ms$/);
  });
});

describe("following the main window's appearance", () => {
  function bridge() {
    let changed: (event: { payload: unknown }) => void = () => {};
    let answer: (settings: unknown) => void = () => {};
    const stub = {
      event: {
        listen: async (_: string, handler: typeof changed) => {
          changed = handler;
          return () => {};
        },
      },
      invoke: () => new Promise((resolve) => (answer = resolve)),
    };
    return {
      stub,
      change: (payload: unknown) => changed({ payload }),
      answer: (s: unknown) => answer(s),
    };
  }

  it("keeps a change that arrives while the saved choice is still being read", async () => {
    const tauri = bridge();
    vi.stubGlobal("window", { ...window, TauriBridge: tauri.stub });
    const island = element();
    const following = followAppAppearance(island as unknown as HTMLElement);
    await Promise.resolve();
    tauri.change({ theme: "porcelain", reduceMotion: true });
    tauri.answer({ appearance: { theme: "midnight", reduceMotion: false } });
    await following;
    expect(island.dataset.theme).toBe("porcelain");
    expect(root.dataset.reduceMotion).toBe("true");
  });

  it("paints the saved choice when nothing changed meanwhile", async () => {
    const tauri = bridge();
    vi.stubGlobal("window", { ...window, TauriBridge: tauri.stub });
    const island = element();
    const following = followAppAppearance(island as unknown as HTMLElement);
    await Promise.resolve();
    tauri.answer({ appearance: { theme: "cinema", reduceMotion: false } });
    await following;
    expect(island.dataset.theme).toBe("cinema");
  });
});
