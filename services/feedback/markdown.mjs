import { encodedName } from "./v3.mjs";

// A fullwidth sign stays readable after GitHub decodes HTML entities. Treat
// code examples conservatively too. Ordinary addresses and URL destinations
// retain their spelling.
function neutralize(text) {
  return text.replace(
    /(?<=\]\()https?:\/\/[^\s<>()\\[\]]+(?=\))|https?:\/\/[^\s<>()\\[\]`*_~]+|(?<![a-z0-9])@(?=[^\s@])|&commat;|&#(?:0*64(?!\d)|x0*40(?![a-f0-9]));?/gi,
    (token) => (token.startsWith("@") || token.startsWith("&") ? "＠" : token),
  );
}

function fileLabel(name) {
  return neutralize(name)
    .replaceAll("&", "&amp;")
    .replace(/[\\!`#()*+.[\]_^~|-]/g, "\\$&");
}

// Fences delimit literal examples. Only pass the intervening Markdown to the
// inline destination rewriter. A closing fence can be longer than its opener.
function outsideFences(text, rewrite) {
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
      output.push(rewrite(text.slice(start, line.index)));
      start = line.index;
      fence = run;
    }
  }
  output.push(fence ? text.slice(start) : rewrite(text.slice(start)));
  return output.join("");
}

function rewriteParagraph(paragraph, files, embedded) {
  const labels = [];
  const tokens = [
    ...paragraph.matchAll(/\\[\\!`[\]]|`+|!\[|\[|\]\(attachment:([^\s)]*)\)|\]|\battachment:\d+/g),
  ];
  // Pair equal-length backtick runs without rescanning a paragraph for each
  // unmatched opener. Keep literal examples out of the embedded-image set.
  const nextRun = new Map();
  const closes = new Map();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i][0];
    if (token[0] !== "`") continue;
    if (nextRun.has(token)) closes.set(i, nextRun.get(token));
    nextRun.set(token, i);
  }
  const pieces = [];
  let start = 0;
  for (let i = 0; i < tokens.length; i++) {
    const match = tokens[i];
    const [token, index] = match;
    if (closes.has(i)) {
      i = closes.get(i);
      continue;
    }
    if (token === "[" || token === "![") labels.push(token);
    else if (token === "]") labels.pop();
    else if (index !== undefined) {
      const label = labels.pop();
      const file = files[Number(index)];
      if (!file || !label || !/^\d+$/.test(index)) return null;
      if (label === "![" && file.type.startsWith("image/")) embedded.add(Number(index));
      pieces.push(paragraph.slice(start, match.index), "](" + file.url + ")");
      start = match.index + token.length;
    } else if (token.startsWith("attachment:")) return null;
  }
  return pieces.join("") + paragraph.slice(start);
}

export function markdownIssue(issue, origin, ids) {
  const files = issue.files.map((file, i) => ({
    ...file,
    url: origin + "/v1/files/" + ids[i] + "/" + encodedName(file.name),
  }));
  const embedded = new Set();
  let invalid = false;
  const source = neutralize(issue.description.trim());
  for (const match of source.matchAll(/\battachment:(\d+)/g)) {
    if (Number(match[1]) >= files.length) return null;
  }
  const description = outsideFences(source, (text) => {
    return text
      .split(/(\r?\n[ \t]*\r?\n)/)
      .map((paragraph) => {
        const rewritten = rewriteParagraph(paragraph, files, embedded);
        if (rewritten === null) invalid = true;
        return rewritten;
      })
      .join("");
  });

  if (invalid) return null;
  const list = files.flatMap((file, i) =>
    embedded.has(i)
      ? []
      : ["- [" + fileLabel(file.name) + "](" + file.url + ") (" + file.size + " bytes)"],
  );
  return {
    title: neutralize(issue.title.trim()),
    markdown: [description, list.join("\n")].filter(Boolean).join("\n\n"),
    basic: issue.basic,
    attached: issue.encrypted > 0,
    encrypted: issue.encrypted,
  };
}
