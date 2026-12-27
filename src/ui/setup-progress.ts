import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";

/** Plain words for Core's Automatic calibration messages, or undefined for any other. */
export function automaticStep(message: string): string | undefined {
  if (message === "Checking Automatic translation performance...")
    return t("Checking translation performance…");
  if (message === "Automatic: starting") return t("Starting the translation engine…");
  const trial = /^Automatic trial: (\d+)\/(\d+)$/.exec(message);
  if (trial)
    return t("Testing translation performance · option {part} of {total}", {
      part: trial[1],
      total: trial[2],
    });
}

export function withEstimate(progress: string, seconds: number): string {
  if (seconds >= 3600)
    return t("{progress} · About {hours} hr left", { progress, hours: Math.ceil(seconds / 3600) });
  if (seconds >= 60)
    return t("{progress} · About {minutes} min left", {
      progress,
      minutes: Math.ceil(seconds / 60),
    });
  if (seconds > 0) return t("{progress} · About {seconds} sec left", { progress, seconds });
  return progress;
}

export interface PackTransfer {
  percent?: number;
  etaSeconds?: number;
  /** The exact amount, when Core reports it. */
  bytes?: number;
  /** Which file of several `percent` covers. Their sizes differ, so there is no amount. */
  file?: { part: number; total: number; percent: number };
  note?: "waiting" | "reconnecting" | "backup";
}

/** Core's progress lines for a recognition pack download. */
export function packTransfer(line: string): PackTransfer | null {
  const measured = /^Recognition pack: (\d{1,3})%(?: \(ETA: ([1-9]\d{0,4})s\))?$/.exec(line);
  if (measured)
    return {
      percent: Math.min(100, Number(measured[1])),
      etaSeconds: measured[2] ? Number(measured[2]) : undefined,
    };
  if (line === "Recognition pack download waiting for data.") return { note: "waiting" };
  if (line === "Recognition pack download trying another source.") return { note: "backup" };
  if (line === "Recognition pack download reconnecting.") return { note: "reconnecting" };
  return null;
}

export function noticeText({
  notice,
  noticeParameters,
}: Pick<UiSnapshot, "notice" | "noticeParameters">): string {
  if (!notice) return "";
  return withEstimate(t(notice, noticeParameters), Number(noticeParameters?.etaSeconds));
}

export function automaticNotice(line: string) {
  const acceleration =
    /^Acceleration(?: (\d+)\/(\d+))?: (\d{1,3})%(?: \(ETA: ([1-9]\d*)s\))?$/.exec(line);
  if (acceleration) {
    return {
      notice: "Acceleration file {part}/{total}: {percent}%",
      noticeParameters: {
        part: acceleration[1] ?? "1",
        total: acceleration[2] ?? "1",
        percent: acceleration[3],
        etaSeconds: Number(acceleration[4] ?? 0),
      },
    };
  }
  if (line === "Checking Automatic translation performance...")
    return { notice: "Checking translation performance…" };
  if (line.startsWith("Downloading the optional Snapdragon"))
    return { notice: "Downloading acceleration…" };
  if (line === "Acceleration download waiting for data.")
    return { notice: "Waiting for download data…" };
  if (line === "Acceleration download reconnecting.") return { notice: "Reconnecting…" };
  return null;
}

export function setupProgress(line: string): string | null {
  const pack = packTransfer(line);
  if (pack?.percent !== undefined)
    return withEstimate(
      t("Downloading recognition pack: {percent}%", { percent: pack.percent }),
      pack.etaSeconds ?? 0,
    );
  if (pack?.note === "backup") return t("Trying a backup download source…");
  if (pack?.note === "waiting") return t("Waiting for download data…");
  if (pack?.note === "reconnecting") return t("Reconnecting…");
  const automatic = automaticNotice(line);
  if (automatic) return noticeText(automatic);
  const model = /^Model: (\d{1,3})%(?: \(ETA: ([1-9]\d{0,4})s\))?(?: \[bytes:(\d+)\])?$/.exec(line);
  if (model) {
    const progress = model[3]
      ? t("Downloading model: {size} ({percent}%)", {
          size: t("{size} MB", { size: (Number(model[3]) / 1e6).toFixed(1) }),
          percent: model[1],
        })
      : t("Downloading model: {percent}%", { percent: model[1] });
    return withEstimate(progress, Number(model[2]));
  }
  const runtime = /^Runtime: (\d{1,3})%$/.exec(line);
  if (runtime) return t("Downloading engine: {percent}%", { percent: runtime[1] });
  if (line === "Model download waiting for data.") return t("Waiting for download data…");
  if (line === "Model download reconnecting.") return t("Reconnecting…");
  if (line === "Model download trying another source.")
    return t("Trying a backup download source…");
  if (line === "Verifying the HY-MT model...") return t("Verifying the model…");
  if (line.startsWith("Checking Windows,")) return t("Checking this PC…");
  if (line.startsWith("Downloading the translation runtime")) return t("Downloading engine…");
  if (
    line === "Preparing the bundled translation runtime..." ||
    line.startsWith("Installing or repairing the translation runtime")
  )
    return t("Installing engine…");
  if (line.startsWith("Downloading Tencent HY-MT")) return t("Downloading model…");
  if (line.startsWith("Warming up and checking")) return t("Checking the engine…");
  if (line.startsWith("Local Translation Engine verified")) return t("Finishing setup…");
  return null;
}
