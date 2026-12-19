import { html } from "lit";
import { t } from "../i18n";
import type { AppController } from "./app-controller";
import type { UiSnapshot } from "./contracts";

export function renderAccelerationOffer(snapshot: UiSnapshot, controller: AppController) {
  return html`
    <dialog
      class="feedback-dialog"
      id="acceleration-offer"
      aria-labelledby="acceleration-title"
      @cancel=${(event: Event) => {
        event.preventDefault();
        controller.automatic.decide("skip");
      }}
    >
      <header class="feedback-header">
        <h2 id="acceleration-title">${t("Use on-device acceleration?")}</h2>
      </header>
      <div class="feedback-fields">
        <p>
          ${t("Download the optional accelerator ({size} MiB) to test translation speed. If you skip, you can install it later in Settings → Check & Repair.", { size: snapshot.accelerationOffer ?? 0 })}
        </p>
      </div>
      <footer class="feedback-footer">
        <div class="feedback-footer-row">
          <button
            class="secondary-button"
            type="button"
            @click=${() => controller.automatic.decide("skip")}
          >
            ${t("Skip and translate")}
          </button>
          <button
            class="primary-button compact"
            type="button"
            @click=${() => controller.automatic.decide("download")}
          >
            ${t("Download and translate")}
          </button>
        </div>
      </footer>
    </dialog>
  `;
}
