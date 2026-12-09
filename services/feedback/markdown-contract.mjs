export const REPOSITORY = "PeterShanxin/Meowcal-Sub";
export const MAX_ISSUE_BODY = 65536;

// Fences delimit literal examples. Only pass the intervening Markdown to the
// inline destination rewriter. A closing fence can be longer than its opener.
export function rewriteReferences(text, destination) {
  const output = [];
  let start = 0;
  let fence;
  for (const line of text.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)/gm)) {
    const [, run, tail] = line;
    if (fence) {
      if (run[0] !== fence[0] || run.length < fence.length || tail.trim()) continue;
      const end = line.index + line[0].length;
      output.push(text.slice(start, end));
      start = end;
      fence = undefined;
    } else if (run[0] !== "`" || !tail.includes("`")) {
      const part = rewriteParagraphs(text.slice(start, line.index), destination);
      if (part === null) return null;
      output.push(part);
      start = line.index;
      fence = run;
    }
  }
  const tail = fence ? text.slice(start) : rewriteParagraphs(text.slice(start), destination);
  if (tail === null) return null;
  output.push(tail);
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
  const rewritten = rewriteReferences(source, (index, image) => {
    const file = files[index];
    if (!file) return null;
    if (image && file.type.startsWith("image/")) embedded.add(index);
    return file.url;
  });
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
