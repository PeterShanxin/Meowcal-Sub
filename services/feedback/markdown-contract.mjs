import { Lexer } from "marked";

export const REPOSITORY = "PeterShanxin/Meowcal-Sub";
export const MAX_ISSUE_BODY = 65536;

// Marked strips list and quote prefixes from nested blocks. Use line numbers
// to keep the original prefixes, indentation and line endings in code examples.
function* codeRanges(blocks, line = 0) {
  for (const block of blocks) {
    const next = line + block.raw.split("\n").length - 1;
    if (block.type === "code") yield [line, block.raw.endsWith("\n") ? next : next + 1];
    else if (block.type === "list") yield* codeRanges(block.items, line);
    else if (block.type === "list_item" || block.type === "blockquote")
      yield* codeRanges(block.tokens, line);
    line = next;
  }
}

export function rewriteReferences(text, destination, { closeFence = false } = {}) {
  if (!/`{3}|~{3}/.test(text)) return rewriteParagraphs(text, destination);
  // Only an open top-level fence can absorb a new, unindented paragraph as code.
  const lexer = new Lexer({ gfm: true, breaks: true });
  const blocks = lexer.blockTokens(text.replace(/\r\n?/g, "\n") + "\n\n.");
  const lines = text.split(/(?<=\n)|(?<=\r)(?!\n)/);
  const output = [];
  let start = 0;
  for (const [from, to] of codeRanges(blocks)) {
    const part = rewriteParagraphs(lines.slice(start, from).join(""), destination);
    if (part === null) return null;
    output.push(part, lines.slice(from, to).join(""));
    start = to;
  }
  const tail = rewriteParagraphs(lines.slice(start).join(""), destination);
  if (tail === null) return null;
  output.push(tail);
  const last = blocks.at(-1);
  const fence = last.type === "code" && /^ {0,3}(`{3,}|~{3,})/.exec(last.raw)?.[1];
  if (fence && closeFence) output.push("\n", fence);
  return output.join("");
}

function rewriteParagraphs(text, destination) {
  const parts = [];
  for (const paragraph of text.split(/(\r?\n[ \t]*\r?\n)/)) {
    const part = rewriteParagraph(paragraph, destination);
    if (part === null) return null;
    parts.push(part);
  }
  return parts.join("");
}

function rewriteParagraph(paragraph, destination) {
  const labels = [];
  const tokens = [
    ...paragraph.matchAll(
      /(\\*)(`+)|\\[\\![\]]|!\[|\[|\]\(attachment:([^\s)]*)\)|\]|\battachment:\d+/g,
    ),
  ];
  // Pair equal-length backtick runs without rescanning a paragraph for each
  // unmatched opener. Keep literal examples out of the embedded-image set.
  const nextRun = new Map();
  const closes = new Map();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const [, slashes, run] = tokens[i];
    if (!run) continue;
    // Outside code an odd backslash escapes the first tick. Inside code the
    // entire raw run can close a span, regardless of preceding slashes.
    const openerLength = run.length - (slashes.length % 2);
    const close = nextRun.get(openerLength);
    if (close !== undefined) closes.set(i, close);
    nextRun.set(run.length, i);
  }
  const pieces = [];
  let start = 0;
  for (let i = 0; i < tokens.length; i++) {
    const match = tokens[i];
    const [token, , , index] = match;
    const close = closes.get(i);
    if (close !== undefined) {
      i = close;
      continue;
    }
    if (token === "[" || token === "![") labels.push(token);
    else if (token === "]") labels.pop();
    else if (index !== undefined) {
      const label = labels.pop();
      if (!label || !/^\d+$/.test(index)) return null;
      const url = destination(Number(index), label === "![");
      if (url === null) return null;
      pieces.push(paragraph.slice(start, match.index), "](" + url + ")");
      start = match.index + token.length;
    } else if (token.startsWith("attachment:")) return null;
  }
  return pieces.join("") + paragraph.slice(start);
}

export function encodedName(name) {
  // Parentheses and apostrophes are legal in a filename and delimit Markdown or header values.
  return encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

// GitHub decodes HTML entities. Use a visible fullwidth sign even in URL-like prose.
export function publicText(text) {
  return text.replace(/(?<![a-z0-9])@|&commat;|&#(?:0*64(?!\d)|x0*40(?![a-f0-9]));?/gi, "＠");
}

function fileLabel(name) {
  return publicText(name)
    .replaceAll("&", "&amp;")
    .replace(/[\\!`#()*+.[\]_^~|-]/g, "\\$&");
}

export function attachmentMarkdown(description, attachments, origin, ids) {
  const files = attachments.map(({ name, type, size }, i) => ({
    name,
    type,
    size,
    url: origin + "/v1/files/" + ids[i] + "/" + encodedName(name),
  }));
  const embedded = new Set();
  const source = publicText(description.trim());
  for (const match of source.matchAll(/\battachment:(\d+)/g)) {
    if (Number(match[1]) >= files.length) return null;
  }
  const rewritten = rewriteReferences(
    source,
    (index, image) => {
      const file = files[index];
      if (!file) return null;
      if (image && file.type.startsWith("image/")) embedded.add(index);
      return file.url;
    },
    { closeFence: true },
  );
  if (rewritten === null) return null;

  const list = files.flatMap((file, i) =>
    embedded.has(i)
      ? []
      : ["- [" + fileLabel(file.name) + "](" + file.url + ") (" + file.size + " bytes)"],
  );
  return [rewritten, list.join("\n")].filter(Boolean).join("\n\n");
}

export function publicIssueBody(markdown, { basic, attached, encrypted, id, version, windows }) {
  const sections = [markdown];
  if (basic) sections.push("App version: `" + version + "`" + (windows ? " · " + windows : ""));
  if (attached) {
    sections.push(
      "[Encrypted diagnostics (maintainers only)](https://github.com/" +
        REPOSITORY +
        "/actions/workflows/open-feedback.yml)" +
        (encrypted ? " (" + encrypted + (encrypted === 1 ? " item)" : " items)") : ""),
    );
  }
  sections.push("Feedback reference: `" + id + "`");
  return sections.join("\n\n");
}
