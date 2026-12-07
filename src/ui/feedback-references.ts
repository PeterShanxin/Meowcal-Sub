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
  const tagged = text.replace(
    /!\[|\]\(attachment:(\d+)\)/g,
    (_, id: string | undefined, offset: number) =>
      id === undefined ? `![~${offset}~` : `](attachment:${id}#at${offset + 2})`,
  );
  marked.walkTokens(marked.lexer(tagged), (token) => {
    if (token.type !== "image") return;
    const match = /^attachment:(\d+)#at(\d+)$/.exec(token.href);
    if (!match || !text.startsWith(`attachment:${match[1]})`, Number(match[2]))) return;
    const opener = /^!\[~(\d+)~/.exec(token.raw);
    refs.push({
      id: Number(match[1]),
      destination: Number(match[2]),
      start: opener ? Number(opener[1]) : undefined,
    });
  });
  return refs;
}

export function removeImageReference(text: string, id: number, occurrence: number) {
  const refs = references(text);
  const ref = refs.filter((r) => r.start !== undefined && r.id === id)[occurrence];
  if (ref?.start === undefined) return text;
  const end = text.indexOf(")", ref.destination) + 1;
  return text.slice(0, ref.start) + text.slice(end);
}
