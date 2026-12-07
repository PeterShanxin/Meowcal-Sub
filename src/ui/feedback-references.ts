import { marked } from "marked";

interface Reference {
  id: number;
  start?: number;
  destination: number;
}

// Mark offsets before lexing so repeated images remain distinct, including
// inside block quotes where the lexer removes line prefixes from token.raw.
function references(text: string) {
  const refs: Reference[] = [];
  let invalid = false;
  const tagged = text.replace(
    /!\[|\]\(attachment:(\d+)\)/g,
    (_, id: string | undefined, offset: number) =>
      id === undefined ? `![~${offset}~` : `](attachment:${id}#at${offset + 2})`,
  );
  marked.walkTokens(marked.lexer(tagged), (token) => {
    if (token.type !== "image" && token.type !== "link") {
      if (token.type === "text" && !token.tokens && /\battachment:\d+/.test(token.text))
        invalid = true;
      return;
    }
    if (!token.href.startsWith("attachment:")) return;
    const match = /^attachment:(\d+)#at(\d+)$/.exec(token.href);
    if (!match || !text.startsWith(`attachment:${match[1]})`, Number(match[2]))) {
      invalid = true;
      return;
    }
    const opener = token.type === "image" && /^!\[~(\d+)~/.exec(token.raw);
    refs.push({
      id: Number(match[1]),
      destination: Number(match[2]),
      start: opener ? Number(opener[1]) : undefined,
    });
  });
  return { refs, invalid };
}

export function removeImageReference(text: string, id: number, occurrence: number) {
  const { refs } = references(text);
  const ref = refs.filter((r) => r.start !== undefined && r.id === id)[occurrence];
  if (ref?.start === undefined) return text;
  const end = text.indexOf(")", ref.destination) + 1;
  return text.slice(0, ref.start) + text.slice(end);
}

export function indexReferences(text: string, files: ReadonlyArray<{ id: number }>) {
  const { refs, invalid } = references(text);
  if (invalid) throw Error("FEEDBACK_REFERENCE");
  const lookup = new Map(refs.map((r) => [r.destination, r.id]));
  return text.replace(/\battachment:(\d+)/g, (literal, digits: string, offset: number) => {
    if (!lookup.has(offset)) {
      if (Number(digits) >= files.length) throw Error("FEEDBACK_REFERENCE");
      return literal;
    }
    const index = files.findIndex((f) => f.id === lookup.get(offset));
    if (index < 0) throw Error("FEEDBACK_REFERENCE");
    return `attachment:${index}`;
  });
}
