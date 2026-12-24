import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUiLanguage } from "../../src/i18n";
import type { UiSnapshot } from "../../src/ui/contracts";
import { TRANSLATED_KEY, dueTour } from "../../src/ui/feature-tour-state";
import {
  DISMISSED_KEY,
  pendingSettingsRecovery,
  recoveryText,
  type SettingsRecovery,
} from "../../src/ui/settings-recovery-state";
import { SETUP_DONE_KEY } from "../../src/ui/setup-plan";

let run: Map<string, string>;

beforeEach(() => {
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  run = new Map();
  vi.stubGlobal("sessionStorage", storage(run));
  vi.stubGlobal(
    "localStorage",
    storage(
      new Map([
        [SETUP_DONE_KEY, "true"],
        [TRANSLATED_KEY, "1"],
      ]),
    ),
  );
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 12) });
});

afterEach(() => {
  setUiLanguage("en");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const recovery = (patch: Partial<SettingsRecovery> = {}): SettingsRecovery => ({
  kind: "restored",
  backupSavedAtMs: new Date(2026, 11, 20, 21, 14).getTime(),
  damagedFile: null,
  ...patch,
});
const snapshot = (settingsRecovery?: SettingsRecovery | null) =>
  ({
    screen: "home",
    settingsRead: "ready",
    running: false,
    busy: "idle",
    error: null,
    settingsRecovery,
  }) as UiSnapshot;

it("says nothing after a normal start", () => {
  expect(pendingSettingsRecovery(snapshot())).toBeNull();
  expect(pendingSettingsRecovery(snapshot(null))).toBeNull();
});

it("stays closed for the rest of the run once closed", () => {
  expect(pendingSettingsRecovery(snapshot(recovery()))).toEqual(recovery());
  run.set(DISMISSED_KEY, "1");
  expect(pendingSettingsRecovery(snapshot(recovery()))).toBeNull();
});

it("holds the feature tours back until it is closed", () => {
  expect(dueTour(snapshot(recovery()))).toBeNull();
  run.set(DISMISSED_KEY, "1");
  expect(dueTour(snapshot(recovery()))).toBe("areas");
});

it("dates the copy, with the year only when it is another one", () => {
  setUiLanguage("en");
  expect(recoveryText(recovery())).toMatch(/copy from December 20 at 9:14.PM\.$/);
  const older = new Date(2025, 11, 20, 21, 14).getTime();
  expect(recoveryText(recovery({ backupSavedAtMs: older }))).toContain("December 20, 2025");
  setUiLanguage("zh-CN");
  expect(recoveryText(recovery())).toBe("设置文件读不出来，已经用 12月20日 21:14 的备份恢复。");
});

it("tells a file in use, a missing backup and lost settings apart", () => {
  setUiLanguage("zh-CN");
  const texts = [
    recoveryText(recovery({ kind: "inUse" })),
    recoveryText(recovery({ kind: "inUse", backupSavedAtMs: null })),
    recoveryText(recovery({ backupSavedAtMs: null })),
    recoveryText(recovery({ kind: "defaults", backupSavedAtMs: null })),
  ];
  expect(texts[0]).toContain("12月20日 21:14 的备份");
  expect(texts[1]).toContain("默认设置");
  for (const text of texts.slice(0, 2)) expect(text).toContain("原文件没动");
  expect(texts[3]).toContain("已经回到默认设置");
  expect(new Set(texts).size).toBe(4);
});
