import { html, nothing, type TemplateResult } from "lit";
import { marked, type Token, type MarkedToken } from "marked";
import { t } from "../i18n";
import type { DraftFile } from "./feedback-files";
import { icon } from "./icons";

export function publicText(text: string) {
  // GitHub renders a fullwidth sign without notifying the named account.
  return text.replace(
    /(?<=\]\()https?:\/\/[^\s<>()\\[\]]+(?=\))|https?:\/\/[^\s<>()\\[\]\x60*_~]+|(?<![a-z0-9])@(?=[^\s@])|&commat;|&#(?:0*64(?!\d)|x0*40(?![a-f0-9]));?/gi,
    (match) => (match.startsWith("@") || match.startsWith("&") ? "＠" : match),
  );
}

export function parseBody(text: string) {
  const tokens = marked.lexer(publicText(text), { gfm: true, breaks: true });
  const referenced = new Set<number>();
  const embedded = new Set<number>();
  marked.walkTokens(tokens, (token) => {
    if (token.type !== "image" && token.type !== "link") return;
    const id = /^attachment:(\d+)$/.exec(token.href)?.[1];
    if (id !== undefined) {
      referenced.add(Number(id));
      if (token.type === "image") embedded.add(Number(id));
    }
  });
  return { tokens, referenced, embedded };
}

export function renderMarkdown(
  tokens: Token[],
  files: DraftFile[],
  remove: (id: number, occurrence: number) => void,
  open: (url: string) => void,
  locked: boolean,
) {
  const occurrences = new Map<number, number>();
  function external(url: string, content: unknown) {
    if (!/^https?:\/\//i.test(url)) return content;
    return html`<a
      href=${url}
      @click=${(e: Event) => {
        e.preventDefault();
        open(url);
      }}
      @auxclick=${(e: Event) => {
        e.preventDefault();
        if ((e as MouseEvent).button === 1) open(url);
      }}
      @contextmenu=${(e: Event) => e.preventDefault()}
      >${content}</a
    >`;
  }
  const children = (items: Token[]): unknown[] => items.map((tok) => render(tok as MarkedToken));
  function render(token: MarkedToken): unknown {
    switch (token.type) {
      case "paragraph":
        return html`<p>${children(token.tokens)}</p>`;
      case "heading": {
        const value = children(token.tokens);
        const headings: TemplateResult[] = [
          html`<h1>${value}</h1>`,
          html`<h2>${value}</h2>`,
          html`<h3>${value}</h3>`,
          html`<h4>${value}</h4>`,
          html`<h5>${value}</h5>`,
          html`<h6>${value}</h6>`,
        ];
        return headings[token.depth - 1];
      }
      case "strong":
        return html`<strong>${children(token.tokens)}</strong>`;
      case "em":
        return html`<em>${children(token.tokens)}</em>`;
      case "del":
        return html`<del>${children(token.tokens)}</del>`;
      case "blockquote":
        return html`<blockquote>${children(token.tokens)}</blockquote>`;
      case "hr":
        return html`<hr />`;
      case "br":
        return html`<br />`;
      case "code":
        return html`<pre><code>${token.text}</code></pre>`;
      case "codespan":
        return html`<code>${token.text}</code>`;
      case "list":
        return token.ordered
          ? html`<ol start=${token.start}>
              ${children(token.items)}
            </ol>`
          : html`<ul>
              ${children(token.items)}
            </ul>`;
      case "list_item":
        return html`<li>${children(token.tokens)}</li>`;
      case "checkbox":
        return html`<input
          aria-label=${t("Task")}
          type="checkbox"
          disabled
          .checked=${token.checked}
        />`;
      case "table":
        return html`<table>
          <thead>
            <tr>
              ${token.header.map((c) => html`<th>${children(c.tokens)}</th>`)}
            </tr>
          </thead>
          <tbody>
            ${token.rows.map(
              (row) =>
                html`<tr>
                  ${row.map((c) => html`<td>${children(c.tokens)}</td>`)}
                </tr>`,
            )}
          </tbody>
        </table>`;
      case "image":
      case "link": {
        const file = files.find((f) => !f.encrypted && `attachment:${f.id}` === token.href);
        if (token.type === "link")
          return file
            ? html`<span class="feedback-file-link">${children(token.tokens)}</span>`
            : external(token.href, children(token.tokens));
        if (!file?.url) return external(token.href, token.text);
        const occurrence = occurrences.get(file.id) ?? 0;
        occurrences.set(file.id, occurrence + 1);
        return html`<span class="feedback-inline-image"
          ><img src=${file.url} alt=${token.text} />
          ${locked ? nothing : html`<button type="button" aria-label=${t("Remove image")} title=${t("Remove image")} @click=${() => remove(file.id, occurrence)}>${icon("close")}</button>`}</span
        >`;
      }
      case "text":
        return token.tokens ? children(token.tokens) : token.text;
      case "html":
      case "escape":
        return token.text;
      default:
        return nothing;
    }
  }
  return children(tokens);
}
