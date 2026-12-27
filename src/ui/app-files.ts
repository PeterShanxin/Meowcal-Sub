import { html, type TemplateResult } from "lit";
import { getLocale, t } from "../i18n";
import type { AppFilesLink } from "./setup-failure";

const labels: Record<AppFilesLink, string> = {
  download: "Download Meowcal Sub",
  windowsSettings: "Open Windows Settings",
};

/** The installer keeps the settings and the model that are already on this PC. */
export async function openAppFiles(link: AppFilesLink): Promise<void> {
  if (link === "windowsSettings") return window.TauriBridge.invoke("open_store_repair");
  const url = `https://meowcal.shanxin.dev/${getLocale() === "zh-CN" ? "zh-CN/" : ""}#download`;
  return window.TauriBridge.invoke("plugin:opener|open_url", { url });
}

export function appFilesButton(
  link: AppFilesLink | undefined,
  failed: () => void,
): TemplateResult | undefined {
  if (!link) return;
  return html`<button
    class="primary-button compact"
    type="button"
    @click=${() => void openAppFiles(link).catch(failed)}
  >
    ${t(labels[link])}
  </button>`;
}
