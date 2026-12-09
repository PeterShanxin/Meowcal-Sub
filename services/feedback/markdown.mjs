import { encodedName, rewriteReferences } from "./markdown-contract.mjs";

// GitHub decodes HTML entities. Use a visible fullwidth sign even in URL-like prose.
function neutralize(text) {
  return text.replace(/(?<![a-z0-9])@|&commat;|&#(?:0*64(?!\d)|x0*40(?![a-f0-9]));?/gi, "＠");
}

function fileLabel(name) {
  return neutralize(name)
    .replaceAll("&", "&amp;")
    .replace(/[\\!`#()*+.[\]_^~|-]/g, "\\$&");
}

export function markdownIssue(issue, origin, ids) {
  const files = issue.files.map((file, i) => ({
    ...file,
    url: origin + "/v1/files/" + ids[i] + "/" + encodedName(file.name),
  }));
  const embedded = new Set();
  const source = neutralize(issue.description.trim());
  for (const match of source.matchAll(/\battachment:(\d+)/g)) {
    if (Number(match[1]) >= files.length) return null;
  }
  const description = rewriteReferences(source, (index, image) => {
    const file = files[index];
    if (!file) return null;
    if (image && file.type.startsWith("image/")) embedded.add(index);
    return file.url;
  });
  if (description === null) return null;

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
