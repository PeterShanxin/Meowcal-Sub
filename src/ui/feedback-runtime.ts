import { html, nothing } from "lit";
import { t } from "../i18n";
import type { RuntimeDiagnostics, RuntimeReader } from "./feedback-model";

function channel(value: RuntimeDiagnostics["channel"]) {
  if (value === "direct") return t("Direct download");
  if (value === "store") return t("Microsoft Store");
  if (value === "portable") return t("Portable");
  return t("Development build");
}

function architecture(value: RuntimeDiagnostics["architecture"]) {
  if (value === "x64") return t("x64");
  if (value === "arm64") return t("ARM64");
  return t("Other processor");
}

function profile(record: RuntimeDiagnostics) {
  const name =
    record.recognitionProfile === "automatic"
      ? t("Automatic")
      : record.recognitionProfile === "compatibility"
        ? t("Compatibility")
        : t("Custom");
  const origin =
    record.profileChoiceOrigin === "user"
      ? t("chosen by you")
      : record.profileChoiceOrigin === "default"
        ? t("app default")
        : t("saved before this record existed");
  return t("{profile}, {origin}", { profile: name, origin });
}

function reader(value: RuntimeReader) {
  if (value.kind === "embedded") return t("Built-in reader");
  if (value.kind === "windows") return t("Windows OCR ({id})", { id: value.id ?? "" });
  if (value.kind === "pack") return t("Downloaded reader ({id})", { id: value.id ?? "" });
  return t("Unknown reader");
}

function backend(record: RuntimeDiagnostics) {
  const name =
    record.translationBackend === "cpu"
      ? t("CPU")
      : record.translationBackend === "gpu"
        ? t("GPU")
        : record.translationBackend === "npu"
          ? t("NPU")
          : t("Not reported");
  if (record.backendReason === "unknown") return name;
  const reason =
    record.backendReason === "accelerated"
      ? t("an accelerator was available")
      : record.backendReason === "cpuLocked"
        ? t("acceleration was withheld after a fault")
        : record.backendReason === "cpuOnlySetting"
          ? t("translation is limited to the CPU")
          : record.backendReason === "noAccelerator"
            ? t("no accelerator was available")
            : t("reason not reported");
  return t("{backend}: {reason}", { backend: name, reason });
}

function fallback(code: RuntimeDiagnostics["fallbackReasons"][number]) {
  if (code === "packMissing") return t("the reader download is missing");
  if (code === "packCorrupt") return t("the reader download failed its check");
  if (code === "initFailed") return t("the reader did not start");
  if (code === "windowsLanguageMissing") return t("the Windows language is not installed");
  return t("the reader is unavailable");
}

function latency(record: RuntimeDiagnostics) {
  const { recognitionMs, translationMs, endToEndMs } = record.latency;
  if (recognitionMs === null || translationMs === null || endToEndMs === null)
    return t("No subtitle was shown yet");
  return t("Reading {reading} ms, translation {translation} ms, in total {total} ms", {
    reading: recognitionMs,
    translation: translationMs,
    total: endToEndMs,
  });
}

/** Every field of the record, in plain words, exactly as it will be sent. */
export function renderRuntimeRecord(record: RuntimeDiagnostics) {
  const errors = Object.entries(record.errorCounts);
  const rows: Array<[string, unknown]> = [
    [t("App and engine versions"), `${record.appVersion} · ${record.coreVersion}`],
    [t("Distribution"), channel(record.channel)],
    [
      t("This PC"),
      t("{architecture}, Windows build {build}", {
        architecture: architecture(record.architecture),
        build: record.windowsBuild,
      }),
    ],
    [t("Recognition profile"), profile(record)],
    [
      t("Reader selection"),
      record.routingOrigin === "automatic"
        ? t("Automatic chose the reader")
        : t("Your profile named the reader"),
    ],
    [t("Reader requested"), reader(record.requestedReader)],
    [t("Reader used"), reader(record.actualReader)],
    [
      t("Reader fallbacks"),
      record.fallbackReasons.length ? record.fallbackReasons.map(fallback).join("; ") : t("None"),
    ],
    [
      t("Languages"),
      t("{source} to {target}, language list version {version}", {
        source: record.sourceTag,
        target: record.targetTag,
        version: record.languageRegistryVersion ?? t("not loaded"),
      }),
    ],
    [t("Translation hardware"), backend(record)],
    [t("Translation model"), record.modelId],
    [
      t("Errors by support code"),
      errors.length ? errors.map(([code, count]) => `${code} × ${count}`).join(", ") : t("None"),
    ],
    [t("Typical delay, last five subtitles"), latency(record)],
    [t("Session length"), t("{seconds} s", { seconds: record.durationSeconds })],
  ];
  return html`<dl class="feedback-runtime">
    ${rows.map(
      ([label, value]) =>
        html`<div>
          <dt>${label}</dt>
          <dd>${value ?? nothing}</dd>
        </div>`,
    )}
  </dl>`;
}
