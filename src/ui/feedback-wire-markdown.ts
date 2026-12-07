// Fences delimit literal examples. Only pass the intervening Markdown to the
// inline destination rewriter. A closing fence can be longer than its opener.
function outsideFences(text: string, rewrite: (text: string) => string) {
  const output = [];
  let start = 0;
  let fence: string | undefined;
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

function rewriteParagraph(paragraph: string, destination: (id: number, image: boolean) => string) {
  const labels: string[] = [];
  const tokens = [
    ...paragraph.matchAll(
      /(\\*)(`+)|\\[\\![\]]|!\[|\[|\]\(attachment:([^\s)]*)\)|\]|\battachment:\d+/g,
    ),
  ];
  // Pair equal-length backtick runs without rescanning a paragraph for each
  // unmatched opener. Keep literal examples out of the embedded-image set.
  const nextRun = new Map<number, number>();
  const closes = new Map<number, number>();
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
      if (!label || !/^\d+$/.test(index)) throw Error("FEEDBACK_REFERENCE");
      pieces.push(
        paragraph.slice(start, match.index),
        "](" + destination(Number(index), label === "![") + ")",
      );
      start = match.index + token.length;
    } else if (token.startsWith("attachment:")) throw Error("FEEDBACK_REFERENCE");
  }
  return pieces.join("") + paragraph.slice(start);
}

export function indexReferences(text: string, files: ReadonlyArray<{ id: number }>) {
  const occurrences = files.map(() => 0);
  const imageReferences = new Set<number>();
  const destination = (id: number, image: boolean) => {
    const index = files.findIndex((f) => f.id === id);
    if (index < 0) throw Error("FEEDBACK_REFERENCE");
    occurrences[index]++;
    if (image) imageReferences.add(index);
    return `attachment:${index}`;
  };
  const description = outsideFences(text, (part) =>
    part
      .split(/(\r?\n[ \t]*\r?\n)/)
      .map((p) => rewriteParagraph(p, destination))
      .join(""),
  );
  for (const match of description.matchAll(/\battachment:(\d+)/g))
    if (Number(match[1]) >= files.length) throw Error("FEEDBACK_REFERENCE");
  return { description, occurrences, imageReferences };
}
