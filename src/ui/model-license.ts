import { t } from "../i18n";
import { html } from "lit";
import license from "../../licenses/tencent-hy/License.txt?raw";
import notice from "../../licenses/tencent-hy/Notice.txt?raw";
import "../styles/model-license.css";

export function renderProviderLine() {
  return html`<p>
    ${t("Meowcal Sub is provided by")}
    <a href="https://github.com/PeterShanxin" target="_blank" rel="noopener noreferrer"
      >Shanxin Li (@PeterShanxin)</a
    >${t(", an individual.")}
  </p>`;
}

export function renderNonAffiliation() {
  return html`<p>
    ${t("Not affiliated with, associated with, sponsored or endorsed by Tencent.")}
  </p>`;
}

export function renderProvider() {
  return html`${renderProviderLine()} ${renderNonAffiliation()}`;
}

/** The agreement word for word. Only its headings are set in bold. */
function licenseText() {
  return license
    .split(/(?<=\n)/)
    .map((line) =>
      /^(?:\d+\.\t[A-Z ]+\.|EXHIBIT A|ACCEPTABLE USE POLICY|TENCENT HY COMMUNITY LICENSE AGREEMENT)\s*$/.test(
        line,
      )
        ? html`<strong>${line}</strong>`
        : line,
    );
}

/** The model license text, without a disclosure around it. */
export function renderModelTerms() {
  return html`<div class="model-terms">
    <p><strong>${t("HY-MT1.5 translation model")}</strong></p>
    <p>
      ${t("The model license excludes use in the European Union, United Kingdom, and South Korea, including use of the model’s outputs in those territories.")}
    </p>
    <p>
      ${t("The model and its outputs are subject to the Tencent HY Community License Agreement below, including its Acceptable Use Policy and sections 5(a) and 5(b). You must comply with applicable laws and that policy. You must not use the model or its outputs to improve other AI models, except Tencent HY or its derivatives.")}
    </p>
    <p>
      ${t("These terms apply to the separately downloaded model and its outputs. Meowcal Sub’s application source remains licensed under AGPL-3.0-only.")}
    </p>
    <p>${notice}</p>
    <pre tabindex="0" aria-label=${t("Tencent HY Community License Agreement")}>
${licenseText()}</pre>
  </div>`;
}

/** The terms below in everyday words. Each line repeats one of them and adds nothing. */
function termsInShort() {
  const lines = [
    [
      t("Where"),
      t(
        "Not in the European Union, the United Kingdom or South Korea. The same goes for the translations it makes.",
      ),
    ],
    [t("How"), t("Follow the law and the Acceptable Use Policy at the end of the agreement.")],
    [
      t("Other AI"),
      t(
        "Don’t use the model or its translations to improve other AI models, except Tencent HY and models derived from it.",
      ),
    ],
  ];
  return html`<div class="model-terms-short">
    <h2>${t("In short")}</h2>
    <dl>
      ${lines.map(
        ([term, text]) =>
          html`<dt>${term}</dt>
            <dd>${text}</dd>`,
      )}
    </dl>
    <h2>${t("The terms you agree to")}</h2>
  </div>`;
}

/** The terms open below the window's edge, so they come up to be read. */
function showOpened({ currentTarget }: Event) {
  const details = currentTarget as HTMLDetailsElement;
  if (details.open) details.scrollIntoView({ block: "start" });
}

export function renderModelLicense() {
  return html`<section class="model-license" aria-label=${t("Translation model terms")}>
    <details @toggle=${showOpened}>
      <summary>${t("Model license and usage terms")}</summary>
      ${termsInShort()} ${renderModelTerms()}
    </details>
  </section>`;
}
