import { describe, expect, it, vi } from "vitest";
import type { EngineStatus, UiSnapshot } from "../../src/ui/contracts";
import { homeGreeting } from "../../src/ui/home-greeting";
import {
  deriveHomePresentation,
  describeFallback,
  firstSessionText,
  isSessionLocked,
  recoveringEngine,
} from "../../src/ui/home-state";
import { defaultAppearance } from "../../src/ui/theme";

vi.stubGlobal("window", {
  OcrLanguageTags: {
    isOcrLanguageAvailable(installed: ReadonlySet<string>, selected: string) {
      return installed.has(selected);
    },
  },
});

it("offers a retry after a failed save without quoting a download", () => {
  const engine = { phase: "folderMissing", recoveryError: "ENGINE_FOLDER_SAVE" };
  expect(deriveHomePresentation(snapshot({ engine }))).toMatchObject({
    title: "Couldn’t save the folder",
    actionLabel: "Try again",
    actionDisabled: false,
  });
});

it.each([
  [{ missingDrive: "D" }, "Connect drive D:", "Repair (1.13 GB)"],
  [{ repairBytes: 12000000 }, "Engine folder not found", "Repair (12.0 MB)"],
  [{ repairPercent: 42 }, "Repairing the engine", "Cancel"],
] as const)("shows the Home recovery action for %o", (fields, title, actionLabel) => {
  const engine = { phase: "folderMissing", repairBytes: 1133080512, ...fields };
  expect(deriveHomePresentation(snapshot({ engine }))).toMatchObject({
    title,
    actionLabel,
    description: "",
    actionDisabled: false,
  });
});

it("keeps the folder label while a reader downloads", () => {
  const home = deriveHomePresentation(
    snapshot({
      engine: { phase: "folderMissing", repairBytes: 0 },
      busy: "saving",
      notice: "Downloading subtitle reader…",
    }),
  );
  expect(home.actionLabel).toBe("Repair (0 MB)");
  expect(home.actionDisabled).toBe(true);
});

it("shows busy work without offering repair or claiming another model load", () => {
  const home = deriveHomePresentation(snapshot({ engine: { phase: "busy" } }));
  expect(home).toMatchObject({
    state: "checking",
    title: "Waiting for the engine",
    action: "none",
    actionDisabled: true,
  });
});

function snapshot(patch: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    settingsRead: "ready",
    settingsSave: { kind: "idle" },
    screen: "home",
    busy: "idle",
    settings: {
      logging: { level: "basic" },
      sourceLanguage: "zh-CN",
      targetLanguage: "en-US",
      captureIntervalMs: 500,
      overlay: {
        subtitlePlate: { pin: null },
        fontSize: 32,
        fontFamily: "Segoe UI",
        textColor: "#fff",
        backgroundColor: "rgba(0,0,0,0.72)",
        offsetY: 10,
        maxWidth: 0,
        showDiagnostics: false,
        showInScreenCapture: false,
        lightBackground: false,
        plateOpacity: 78,
      },
      translation: {
        enableLocalEngine: true,
        allowMockFallback: false,
        keepNames: true,
        nameCloud: { enabled: false, provider: "openai", baseUrl: "", model: "" },
        promptMaxSourceChars: 300,
        promptMaxContextChars: 600,
        contextResetGapMs: 6000,
        translateAllOcrText: false,
        localEngine: { model: null, timeoutMs: 30000, cpuOnly: false },
        ocr: {
          gpuDetection: false,
          confidenceThreshold: 0.5,
          preprocessingEnabled: true,
          grayscale: true,
          contrastEnhancement: true,
          binarize: true,
          enableMultiPass: false,
          multiPassCount: 2,
          validationStrictness: "moderate",
          engine: "windows",
        },
      },
      findSubtitles: true,
      autoAreaLimit: 2,
      suggestNewPlace: true,
      minimizeToTray: true,
      appearance: defaultAppearance,
    },
    region: { x: 0, y: 0, width: 1000, height: 120 },
    engine: { phase: "ready", serviceRunning: true },
    ocrLanguages: new Set(["zh-CN"]),
    running: false,
    error: null,
    notice: null,
    captureWarning: null,
    developerMode: false,
    update: { kind: "idle" },
    appVersion: "0.6.6",
    ...patch,
  };
}

describe("recognition readiness", () => {
  const withEngine = (engine: "ppOcrV6" | "windows", sourceLanguage = "zh-CN") => {
    const base = snapshot({ ocrLanguages: new Set() });
    return {
      ...base,
      settings: {
        ...base.settings,
        sourceLanguage,
        translation: {
          ...base.settings.translation,
          ocr: { ...base.settings.translation.ocr, engine },
        },
      },
    };
  };

  it("needs no Windows language pack when PP-OCRv6 reads the subtitles", () => {
    expect(deriveHomePresentation(withEngine("ppOcrV6")).action).toBe("start");
    expect(deriveHomePresentation(withEngine("windows")).action).toBe("installOcr");
  });

  it("offers the Korean pack in Automatic when Windows cannot read Korean", () => {
    expect(deriveHomePresentation(withEngine("ppOcrV6", "ko-KR"))).toMatchObject({
      action: "installOcr",
      actionLabel: "Install reader (13.4 MB)",
    });
  });
});

describe("deriveHomePresentation", () => {
  it.each([
    [snapshot({ busy: "loading" }), "none", "Checking"],
    [snapshot({ running: true }), "stop", "Running"],
    [snapshot({ running: true, busy: "stopping" }), "stop", "Running"],
    [snapshot({ busy: "selecting" }), "start", "Select area"],
    [snapshot({ busy: "warming" }), "none", "Starting"],
    [snapshot({ busy: "starting" }), "none", "Starting"],
    [snapshot({ engine: { phase: "notInstalled" } }), "setup", "Setup needed"],
    [snapshot({ engine: { phase: "notinstalled" } }), "setup", "Setup needed"],
    [
      snapshot({ engine: { phase: "error", supportCode: "ENGINE_BROKEN" } }),
      "repair",
      "Needs repair",
    ],
    [snapshot({ engine: { phase: "noModels" } }), "repair", "Needs repair"],
    [snapshot({ engine: { phase: "preparing" } }), "none", "Preparing"],
    [snapshot({ engine: { phase: "unknown" } }), "repair", "Needs repair"],
    [snapshot({ engine: { phase: "unexpected" } }), "repair", "Needs repair"],
    [snapshot({ engine: { phase: "backendUnavailable" } }), "none", "Backend offline"],
    [snapshot({ error: "save failed" }), "start", "Ready"],
    [snapshot({ ocrLanguages: new Set() }), "installOcr", "Almost ready"],
    [snapshot({ region: null }), "start", "Ready"],
    [snapshot({ engine: { phase: "notRunning" } }), "start", "Ready"],
    [snapshot({ engine: { phase: "notrunning" } }), "start", "Ready"],
  ])("maps runtime state to one action", (input, action, statusLabel) => {
    const result = deriveHomePresentation(input);
    expect(result.action).toBe(action);
    expect(result.statusLabel).toBe(statusLabel);
    expect(result.actionLabel).toBeTruthy();
    // A line under the button only carries what the rest of Home does not say (#522).
    if (!result.supportCode && input.engine?.phase !== "backendUnavailable")
      expect(result.supportLine).toBe("");
  });

  it("keeps preparing disabled and never offers start", () => {
    const result = deriveHomePresentation(snapshot({ engine: { phase: "preparing" } }));

    expect(result).toMatchObject({
      state: "checking",
      action: "none",
      actionDisabled: true,
      statusLabel: "Preparing",
    });
  });

  it.each(["unknown", "unexpected", "", undefined])(
    "routes phase %j to attention instead of Ready",
    (phase) => {
      const result = deriveHomePresentation(snapshot({ engine: { phase } }));

      expect(result).toMatchObject({
        state: "attention",
        action: "repair",
        statusLabel: "Needs repair",
      });
    },
  );

  it("keeps a repair support code out of the sentence so it can be read out exactly", () => {
    const result = deriveHomePresentation(
      snapshot({ engine: { phase: "error", supportCode: "ENGINE_HEALTH_FAILED" } }),
    );

    expect(result).toMatchObject({
      supportLine: "Support code",
      supportCode: "ENGINE_HEALTH_FAILED",
      supportTone: "danger",
    });
  });

  it("routes a missing engine status to attention instead of Ready", () => {
    const result = deriveHomePresentation(snapshot({ engine: null }));

    expect(result).toMatchObject({
      state: "attention",
      action: "repair",
      statusLabel: "Needs repair",
    });
  });

  it.each(["ready", "notRunning", "notrunning"])(
    "allows valid readiness phase %s to progress to the start action",
    (phase) => {
      const result = deriveHomePresentation(snapshot({ engine: { phase } }));

      expect(result).toMatchObject({
        state: "ready",
        action: "start",
        statusLabel: "Ready",
        title: homeGreeting(),
      });
    },
  );

  it("says how to begin until an area was chosen", () => {
    const settings = { ...snapshot().settings, findSubtitles: false };
    const description = (patch: Partial<UiSnapshot>) =>
      deriveHomePresentation(snapshot({ region: null, settings, ...patch })).description;
    expect(description({})).toBe("Open your video, then draw a box around its subtitles.");
    expect(description({ region: snapshot().region })).toBe("");
    expect(description({ lastAreas: true })).toBe("");
    expect(description({ settings: snapshot().settings })).toBe("");
    expect(firstSessionText(true)).toContain("Start translation");
    // The notice about recovered settings comes first.
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    const settingsRecovery = {
      kind: "defaults",
      backupSavedAtMs: null,
      damagedFile: null,
      canRestart: true,
    } as const;
    expect(description({ settingsRecovery })).toBe("");
    vi.stubGlobal("sessionStorage", { getItem: () => "1" });
    expect(description({ settingsRecovery })).toContain("draw a box");
  });
});

describe("Home capture warnings", () => {
  it("keeps a healthy session running without a support line", () => {
    const result = deriveHomePresentation(snapshot({ running: true }));
    expect(result).toMatchObject({
      state: "running",
      statusLabel: "Running",
      action: "stop",
      actionDisabled: false,
      supportLine: "",
      supportTone: "success",
    });
  });

  it("shows a non-fatal capture report on a running session", () => {
    const result = deriveHomePresentation(
      snapshot({
        running: true,
        captureWarning: "Using GDI fallback - video content may not capture correctly",
      }),
    );

    expect(result).toMatchObject({
      state: "running",
      supportLine: "Compatibility capture · Protected video may not be read",
      supportTone: "warning",
    });
  });
});

describe("Home session controls", () => {
  it.each(["selecting", "warming", "starting", "stopping"] as const)(
    "locks the language pair and area while translation is %s",
    (busy) => {
      expect(isSessionLocked(snapshot({ busy, running: busy === "stopping" }))).toBe(true);
    },
  );

  it("locks them while translation runs and unlocks them when it is ready", () => {
    expect(isSessionLocked(snapshot({ running: true }))).toBe(true);
    expect(isSessionLocked(snapshot())).toBe(false);
  });
});

it("names a fallback reader and its reason in words, not internal ids", () => {
  expect(describeFallback("windows:ru-RU", "packMissing")).toBe(
    "Reading with Windows OCR because its reader pack is not installed.",
  );
  expect(describeFallback("pack:eslav", "initFailed")).toBe(
    "Reading with the downloaded reader because the preferred reader could not start.",
  );
  expect(describeFallback("embedded", "somethingNew")).toBe(
    "Reading with the built-in reader because the preferred reader is unavailable.",
  );
});

describe("Home after a recognition language install", () => {
  const missing = { sourceLanguage: "ko-KR" };
  function korean(patch: Partial<UiSnapshot>) {
    const base = snapshot(patch);
    const settings = structuredClone(base.settings);
    settings.translation.ocr.engine = "windows";
    settings.translation.ocr.choice = "custom";
    return {
      ...base,
      settings: { ...settings, ...missing },
      ocrLanguages: new Set(["en-US"]),
    };
  }

  it("keeps a failed install on Home for the same source language", () => {
    const failed = korean({
      recognitionInstall: { source: "ko", outcome: "failed", code: "0x800F081F" },
    });
    expect(deriveHomePresentation(failed)).toMatchObject({
      action: "installOcr",
      supportLine: expect.stringContaining("(0x800F081F)"),
      supportTone: "danger",
    });
  });

  it("asks for a restart as a warning, and forgets the attempt for another source", () => {
    const restart = korean({ recognitionInstall: { source: "ko", outcome: "restartRequired" } });
    expect(deriveHomePresentation(restart)).toMatchObject({
      supportLine: "Restart Windows to finish installing Korean recognition.",
      supportTone: "warning",
    });
    const other = korean({ recognitionInstall: { source: "ja", outcome: "failed" } });
    expect(deriveHomePresentation(other).supportLine).toBe("");
  });
});

describe("start action", () => {
  const withFinding = (findSubtitles: boolean) => {
    const base = snapshot();
    return snapshot({ settings: { ...base.settings, findSubtitles } });
  };

  it("starts straight away when subtitles are found automatically", () => {
    expect(deriveHomePresentation(withFinding(true))).toMatchObject({
      state: "ready",
      actionLabel: "Start translation",
      actionIcon: "play",
    });
  });

  it("asks for an area first when finding is off", () => {
    expect(deriveHomePresentation(withFinding(false))).toMatchObject({
      state: "ready",
      actionLabel: "Select subtitle area",
      actionIcon: "area",
    });
  });
});

it("locks Core settings while recovering the engine, not during a normal start", () => {
  const locked = (engine: EngineStatus, busy: UiSnapshot["busy"] = "idle") =>
    recoveringEngine({ engine, busy } as UiSnapshot);
  expect(locked({ phase: "preparing" })).toBe(false);
  expect(locked({ phase: "busy" })).toBe(false);
  expect(locked({ phase: "ready" }, "saving")).toBe(false);
  expect(locked({ phase: "busy", searching: true })).toBe(true);
  expect(locked({ phase: "folderMissing", repairPercent: 0 })).toBe(true);
  expect(locked({ phase: "folderMissing" }, "saving")).toBe(true);
  expect(locked({ phase: "folderMissing" })).toBe(false);
});
