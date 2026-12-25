import { describe, expect, it, vi } from "vitest";
import {
  applyRecognition,
  profileOf,
  profiles,
  forSettings,
  upgradeHint,
  packLabel,
  dismissalKey,
  describeInstall,
  installRecognitionLanguage,
} from "../../src/ui/recognition";
import { defaultSettings, mergeSettings, recognitionPresets } from "../../src/ui/settings-defaults";

vi.stubGlobal("window", {
  OcrLanguageTags: {
    isOcrLanguageAvailable: (installed: ReadonlySet<string>, tag: string) => installed.has(tag),
  },
});

function settings() {
  return structuredClone(defaultSettings);
}

describe("recognition profiles", () => {
  it("starts new installs on the automatic profile", () => {
    expect(profileOf(settings())).toBe("automatic");
  });

  it("keeps GPU detection opt-in across upgrades and independent of translation", () => {
    const old = settings();
    expect(old.translation.ocr.gpuDetection).toBe(false);
    Reflect.deleteProperty(old.translation.ocr, "gpuDetection");
    const upgraded = mergeSettings(old);
    expect(upgraded.translation.ocr.gpuDetection).toBe(false);
    const translation = structuredClone(upgraded.translation.localEngine);
    applyRecognition(upgraded, { gpuDetection: true });
    expect(upgraded.translation.localEngine).toEqual(translation);
    expect(profileOf(upgraded)).toBe("automatic");
    applyRecognition(upgraded, profiles.compatibility);
    Object.assign(upgraded.translation.ocr, recognitionPresets.fast);
    expect(mergeSettings(upgraded).translation.ocr.gpuDetection).toBe(true);
    applyRecognition(upgraded, { gpuDetection: false });
    expect(upgraded.translation.localEngine.cpuOnly).toBe(true);
    expect(profileOf(upgraded)).toBe("compatibility");
  });

  it("sets the recognizer and the translation device together", () => {
    const chosen = settings();
    applyRecognition(chosen, profiles.compatibility);
    expect(chosen.translation.ocr.engine).toBe("windows");
    expect(chosen.translation.localEngine.cpuOnly).toBe(true);
    expect(profileOf(chosen)).toBe("compatibility");
  });

  it("keeps the reader profile when only CPU-only changes", () => {
    for (const choice of ["automatic", undefined] as const) {
      const chosen = settings();
      chosen.translation.ocr.choice = choice;
      applyRecognition(chosen, { cpuOnly: true });
      expect(chosen.translation.ocr.engine).toBe("ppOcrV6");
      expect(chosen.translation.localEngine.cpuOnly).toBe(true);
      expect(chosen.translation.ocr.choice).toBe(choice);
      expect(profileOf(chosen)).toBe(choice ? "automatic" : "custom");
      chosen.sourceLanguage = "ko";
      expect(forSettings(chosen, new Set(["ko-KR"])).ready).toBe(true);
      expect(forSettings(chosen, new Set()).offer?.id).toBe(choice ? "korean" : undefined);
      chosen.sourceLanguage = "ru";
      expect(forSettings(chosen, new Set()).offer?.id).toBe("eslav");
    }
  });

  it("reports an older mixed choice as custom", () => {
    const mixed = settings();
    mixed.translation.ocr.choice = "unknown";
    mixed.translation.localEngine.cpuOnly = true;
    expect(profileOf(mixed)).toBe("custom");
  });
});

it("keeps an Advanced engine custom even when the engine and CPU match Automatic", () => {
  const chosen = settings();
  applyRecognition(chosen, { engine: "ppOcrV6" });
  expect(profileOf(chosen)).toBe("custom");
  chosen.sourceLanguage = "ko";
  expect(forSettings(chosen, new Set(["ko-KR"]))).toMatchObject({
    ready: false,
    offer: undefined,
    windowsTag: undefined,
  });
});

it("offers the admitted pack with its download size when no reader can start", () => {
  const chosen = settings();
  chosen.sourceLanguage = "ru";
  const { ready, offer } = forSettings(chosen, new Set(["en-US"]));
  expect(ready).toBe(false);
  expect(offer?.id).toBe("eslav");
  expect(packLabel(offer!)).toBe(`Install reader (${(offer!.size / 1e6).toFixed(1)} MB)`);
  applyRecognition(chosen, profiles.compatibility);
  expect(forSettings(chosen, new Set())).toMatchObject({ ready: false, offer: undefined });
});

it("limits reader offers to a live automatic fallback, and remembers each language separately", () => {
  const hidden = new Set<string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => (hidden.has(key) ? "1" : null) });
  const session = {
    profile: "automatic" as const,
    reader: "windows:ru-RU",
    choiceOrigin: "user" as const,
    reason: "packMissing",
    sourceLanguage: "ru",
  };
  expect(upgradeHint("ru", session)?.pack.id).toBe("eslav");
  expect(upgradeHint("ru", { ...session, profile: "custom" })).toBeUndefined();
  expect(upgradeHint("ru", { ...session, reader: "pack:eslav" })).toBeUndefined();
  expect(upgradeHint("ru", { ...session, reason: "initFailed" })?.pack.id).toBe("eslav");
  expect(upgradeHint("ru")).toBeUndefined();
  expect(
    upgradeHint("ko", { ...session, reader: "windows:ko-KR", sourceLanguage: "ko" })?.pack.id,
  ).toBe("korean");
  hidden.add(dismissalKey("ru"));
  expect(upgradeHint("ru", session)).toBeUndefined();
  expect(upgradeHint("uk", { ...session, sourceLanguage: "uk" })?.pack.id).toBe("eslav");
  vi.unstubAllGlobals();
});

describe("Windows recognizer install", () => {
  function windowsReturning(outcome: unknown, languages: string[]) {
    const calls: string[] = [];
    vi.stubGlobal("window", {
      OcrLanguageTags: {
        isOcrLanguageAvailable: (installed: ReadonlySet<string>, tag: string) => installed.has(tag),
      },
      TauriBridge: {
        invoke: async (command: string) => {
          calls.push(command);
          return command === "install_ocr_language" ? outcome : languages;
        },
      },
    });
    return calls;
  }

  it("reports success only when the recognizer is listed afterwards", async () => {
    const calls = windowsReturning({ status: "completed" }, ["en-US", "ko-KR"]);
    const result = await installRecognitionLanguage("ko");
    expect(calls).toEqual(["install_ocr_language", "get_ocr_languages"]);
    expect(result.failure).toBeUndefined();
    expect(result.languages.has("ko-KR")).toBe(true);
  });

  it("asks for a restart when Windows installed the capability but the recognizer is not listed", async () => {
    windowsReturning({ status: "completed" }, ["en-US"]);
    const { failure } = await installRecognitionLanguage("ko");
    expect(failure).toEqual({ source: "ko", outcome: "restartRequired", code: undefined });
    expect(describeInstall(failure!)).toBe(
      "Restart Windows to finish installing Korean recognition.",
    );
  });

  it("keeps the Windows error code of a failed install", async () => {
    windowsReturning({ status: "failed", code: "0x800F081F" }, ["en-US"]);
    const { failure } = await installRecognitionLanguage("ko");
    expect(describeInstall(failure!)).toBe(
      "Couldn’t install Korean recognition (0x800F081F). Restart Windows and try again, or install it in Settings > Time & language > Language & region.",
    );
  });

  it("names a declined or closed installer and a pending restart", async () => {
    windowsReturning({ status: "cancelled" }, []);
    expect((await installRecognitionLanguage("ko")).failure?.outcome).toBe("cancelled");
    windowsReturning({ status: "restartPending" }, []);
    const { failure } = await installRecognitionLanguage("ko");
    expect(describeInstall(failure!)).toContain(
      "Restart Windows, then install Korean recognition.",
    );
    vi.unstubAllGlobals();
  });
});
