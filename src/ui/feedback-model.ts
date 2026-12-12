import type { UiSnapshot } from "./contracts";

export const feedbackTypes = {
  translation: "Translation quality",
  ocr: "Text recognition issue",
  subtitles: "Missing subtitles",
  error: "Application error",
  suggestion: "Feature suggestion",
  other: "Other",
} as const;
export type FeedbackType = keyof typeof feedbackTypes;

export function feedbackIssueUrl(issue: number) {
  return `https://github.com/PeterShanxin/Meowcal-Sub/issues/${issue}`;
}

export type MaterialKind = "translation" | "ocr" | "screenshot" | "log" | "path" | "runtime";

export interface RuntimeReader {
  kind: "embedded" | "windows" | "pack" | "unknown";
  id?: string;
}

/** Schema version 1: docs/schemas/runtime-diagnostics.v1.schema.json. */
export interface RuntimeDiagnostics {
  schemaVersion: 1;
  appVersion: string;
  coreVersion: string;
  channel: "direct" | "store" | "portable" | "development";
  architecture: "x64" | "arm64" | "other";
  windowsBuild: number;
  recognitionProfile: "automatic" | "compatibility" | "custom";
  profileChoiceOrigin: "user" | "default" | "unknown";
  routingOrigin: "automatic" | "explicit";
  requestedReader: RuntimeReader;
  actualReader: RuntimeReader;
  languageRegistryVersion: number | null;
  sourceTag: string;
  targetTag: string;
  translationBackend: "cpu" | "gpu" | "npu" | "unknown";
  backendReason: "accelerated" | "cpuLocked" | "cpuOnlySetting" | "noAccelerator" | "unknown";
  modelId: string;
  fallbackReasons: Array<
    "packMissing" | "packCorrupt" | "initFailed" | "windowsLanguageMissing" | "readerUnavailable"
  >;
  errorCounts: Record<string, number>;
  latency: {
    recognitionMs: number | null;
    translationMs: number | null;
    endToEndMs: number | null;
  };
  durationSeconds: number;
}

export interface FeedbackMaterial {
  id: string;
  kind: MaterialKind;
  label: string;
  text?: string | null;
  imageDataUrl?: string | null;
  runtime?: RuntimeDiagnostics | null;
}

export interface FeedbackPreview {
  snapshotId: string;
  receiverOrigin: string;
  version: string;
  windows: string;
  stages: Array<{ stage: string; status: string; elapsedMs: number | null; code: string | null }>;
  materials: FeedbackMaterial[];
}

export type PreviewResult = Promise<FeedbackPreview | null>;

export function requestPreview(faultCode: string | null, faultToken?: string): PreviewResult {
  return window.TauriBridge.invoke<FeedbackPreview>("feedback_preview", {
    faultCode,
    faultToken,
  }).catch(() => null);
}

export function currentFault(
  snapshot: UiSnapshot,
): { code: string; identity: string; token?: string } | null {
  if (snapshot.error)
    return {
      code:
        snapshot.captureFault?.message === snapshot.error
          ? snapshot.captureFault.code
          : "APP_ERROR",
      identity: snapshot.error,
      token:
        snapshot.captureFault?.message === snapshot.error ? snapshot.captureFault.token : undefined,
    };
  if (snapshot.settingsSave.kind === "error")
    return { code: "APP_ERROR", identity: snapshot.settingsSave.message };
  if (snapshot.captureWarning) return { code: "APP_ERROR", identity: snapshot.captureWarning };
  const engine = snapshot.engine;
  if (
    engine &&
    ["error", "noModels", "nomodels", "damaged", "invalid"].includes(engine.phase ?? "")
  ) {
    const code = /^ENGINE_[A-Z0-9_]{1,64}$/.test(engine.supportCode ?? "")
      ? engine.supportCode!
      : "APP_ERROR";
    return { code, identity: code };
  }
  return null;
}
