import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAppearance,
  chooseFamily,
  defaultAppearance,
  followAppAppearance,
  followSystemTheme,
  installMotionTokens,
  normalizeAppearance,
  resolveTheme,
  savedAppearance,
  uiThemes,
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
const stored = new Map<string, string>();
const listeners = new Set<() => void>();

beforeEach(() => {
  vi.useFakeTimers();
  root = element();
  systemLight = false;
  reducedBySystem = false;
  listeners.clear();
  vi.stubGlobal("document", { documentElement: root });
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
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
  it("gives a new user Sketch, following Windows", () => {
    expect(normalizeAppearance(undefined)).toEqual(defaultAppearance);
    expect(defaultAppearance).toMatchObject({
      family: "sketch",
      mode: "system",
      origin: "default",
    });
  });

  it.each(uiThemes)("keeps the %s look saved before there were several themes", (theme) => {
    const kept = normalizeAppearance({ theme, reduceMotion: true });
    expect(kept).toMatchObject({ family: "classic", theme, reduceMotion: true, origin: "kept" });
    for (const light of [true, false])
      expect(resolveTheme(kept, light)).toBe(
        theme === "system" ? (light ? "porcelain" : "midnight") : theme,
      );
  });

  it("falls back for a value this version does not know", () => {
    expect(
      normalizeAppearance({
        family: "neon",
        mode: "dusk",
        theme: "neon",
        origin: 1,
        notice: null,
        reduceMotion: "yes",
      }),
    ).toEqual(defaultAppearance);
  });

  it("follows Windows only when asked to", () => {
    const of = (family: "sketch" | "minimal", mode: "system" | "light" | "dark", light: boolean) =>
      resolveTheme({ family, mode, theme: "aurora" }, light);
    expect(of("sketch", "system", true)).toBe("sketch-light");
    expect(of("sketch", "system", false)).toBe("sketch-dark");
    expect(of("minimal", "light", false)).toBe("minimal-light");
    expect(of("minimal", "dark", true)).toBe("minimal-dark");
  });
});

describe("settings from an earlier version", () => {
  const engine = { translation: { localEngine: { model: "hy-mt" } } };
  const paintedBefore = (value: unknown) => stored.set("meowcal.appearance", JSON.stringify(value));

  it("keeps the saved palette", () => {
    expect(savedAppearance({ ...engine, appearance: { theme: "cinema" } })).toMatchObject({
      family: "classic",
      theme: "cinema",
      origin: "kept",
      notice: "none",
    });
  });

  it("keeps Midnight for someone who never opened the theme choices", () => {
    expect(savedAppearance(engine)).toMatchObject({ family: "classic", theme: "midnight" });
  });

  it("keeps the last look painted when the settings hold none", () => {
    paintedBefore({ theme: "aurora", reduceMotion: false });
    expect(savedAppearance(engine)).toMatchObject({ family: "classic", theme: "aurora" });
  });

  it("does not take a new user for an earlier one after setup", () => {
    expect(savedAppearance({ translation: { localEngine: { model: null } } })).toEqual(
      defaultAppearance,
    );
    paintedBefore(defaultAppearance);
    expect(savedAppearance(engine)).toEqual(defaultAppearance);
  });
});

describe("choosing a theme", () => {
  it("tells a new user's pick from an earlier user's move and return", () => {
    const picked = chooseFamily(defaultAppearance, "classic");
    expect(picked).toMatchObject({ family: "classic", origin: "chosen" });
    expect(chooseFamily(picked, "sketch").origin).toBe("chosen");

    const moved = chooseFamily(normalizeAppearance({ theme: "aurora" }), "sketch");
    expect(moved).toMatchObject({ family: "sketch", theme: "aurora", origin: "switched" });
    const back = chooseFamily(moved, "classic");
    expect(back).toMatchObject({ family: "classic", theme: "aurora", origin: "returned" });
    expect(chooseFamily(back, "minimal").origin).toBe("switched");
  });

  it("changes nothing when the theme is already the current one", () => {
    expect(chooseFamily(defaultAppearance, "sketch")).toBe(defaultAppearance);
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
    expect(JSON.parse(stored.get("meowcal.appearance")!)).toMatchObject({ theme: "cinema" });
  });
});
