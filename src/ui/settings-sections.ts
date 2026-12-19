import { html, nothing, type TemplateResult } from "lit";
import { t } from "../i18n";

export type SettingsSection =
  "general" | "translation" | "shortcuts" | "engine" | "privacy" | "logs" | "help" | "about";

const labels: Record<SettingsSection, string> = {
  general: "General",
  translation: "Translation",
  shortcuts: "Shortcuts",
  engine: "Engine",
  privacy: "Privacy",
  logs: "Logs",
  help: "Help",
  about: "About",
};

export function sectionLabel(section: SettingsSection): string {
  return t(labels[section]);
}

/** Shortcuts only appear once the backend has reported them. */
export function availableSections(hasShortcuts: boolean): SettingsSection[] {
  return (Object.keys(labels) as SettingsSection[]).filter(
    (section) => hasShortcuts || section !== "shortcuts",
  );
}

export function renderSettingsNav(
  sections: readonly SettingsSection[],
  current: SettingsSection,
  hasUpdate: boolean,
  onSection: (section: SettingsSection) => void,
): TemplateResult {
  return html`
    <nav class="settings-nav" aria-label=${t("Settings sections")}>
      ${sections.map((section) => {
        const flagged = section === "about" && hasUpdate;
        return html`
          <button
            type="button"
            class="settings-nav-item"
            aria-current=${section === current ? "page" : nothing}
            aria-label=${flagged ? `${sectionLabel(section)} · ${t("Update available")}` : nothing}
            @click=${() => onSection(section)}
          >
            <span>${sectionLabel(section)}</span>
            ${flagged ? html`<span class="nav-indicator" aria-hidden="true"></span>` : nothing}
          </button>
        `;
      })}
    </nav>
  `;
}
