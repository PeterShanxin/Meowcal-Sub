import { rewriteReferences } from "../../services/feedback/markdown-contract.mjs";

export function indexReferences(text: string, files: ReadonlyArray<{ id: number }>) {
  const description = rewriteReferences(text, (id) => {
    const index = files.findIndex((f) => f.id === id);
    if (index < 0) return null;
    return `attachment:${index}`;
  });
  if (description === null) throw Error("FEEDBACK_REFERENCE");
  for (const match of description.matchAll(/\battachment:(\d+)/g))
    if (Number(match[1]) >= files.length) throw Error("FEEDBACK_REFERENCE");
  return description;
}
