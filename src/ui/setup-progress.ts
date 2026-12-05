import { t } from "../i18n";
export function setupProgress(line: string): string | null {
  const model = /^Model: (\d{1,3})%(?: \(ETA: ([1-9]\d{0,4})s\))?$/.exec(line);
  if (model) {
    const percent = model[1];
    const seconds = Number(model[2]);
    if (seconds >= 3600) {
      return t("Downloading model: {percent}% · About {hours} hr left", {
        percent,
        hours: Math.ceil(seconds / 3600),
      });
    }
    if (seconds >= 60) {
      return t("Downloading model: {percent}% · About {minutes} min left", {
        percent,
        minutes: Math.ceil(seconds / 60),
      });
    }
    if (seconds > 0) {
      return t("Downloading model: {percent}% · About {seconds} sec left", { percent, seconds });
    }
    return t("Downloading model: {percent}%", { percent });
  }
  const runtime = /^Runtime: (\d{1,3})%$/.exec(line);
  if (runtime) return t("Downloading engine: {percent}%", { percent: runtime[1] });
  if (line === "Model download waiting for data.") return t("Waiting for download data…");
  if (line === "Model download reconnecting.") return t("Reconnecting…");
  if (line === "Verifying the HY-MT model...") return t("Verifying the model…");
  if (line.startsWith("Checking Windows,")) return t("Checking this PC…");
  if (line.startsWith("Downloading the translation runtime")) return t("Downloading engine…");
  if (line.startsWith("Installing or repairing the translation runtime"))
    return t("Installing engine…");
  if (line.startsWith("Downloading Tencent HY-MT")) return t("Downloading model…");
  if (line.startsWith("Warming up and checking")) return t("Checking the engine…");
  if (line.startsWith("Local Translation Engine verified")) return t("Finishing setup…");
  return null;
}
