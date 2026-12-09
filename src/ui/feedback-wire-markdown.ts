import { rewriteReferences } from "../../services/feedback/markdown-contract.mjs";

export function indexReferences(text: string, files: ReadonlyArray<{ id: number }>) {
  const occurrences = files.map(() => 0);
  const imageReferences = new Set<number>();
  const destination = (id: number, image: boolean) => {
    const index = files.findIndex((f) => f.id === id);
    if (index < 0) return null;
    occurrences[index]++;
    if (image) imageReferences.add(index);
    return `attachment:${index}`;
  };
  const description = rewriteReferences(text, destination);
  if (description === null) throw Error("FEEDBACK_REFERENCE");
  for (const match of description.matchAll(/\battachment:(\d+)/g))
    if (Number(match[1]) >= files.length) throw Error("FEEDBACK_REFERENCE");
  return { description, occurrences, imageReferences };
}
