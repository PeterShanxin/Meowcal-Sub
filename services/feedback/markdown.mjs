import { attachmentMarkdown, publicText } from "./markdown-contract.mjs";

export function markdownIssue(issue, origin, ids) {
  const markdown = attachmentMarkdown(issue.description, issue.files, origin, ids);
  if (markdown === null) return null;
  return {
    title: publicText(issue.title.trim()),
    markdown,
    basic: issue.basic,
    attached: issue.encrypted > 0,
    encrypted: issue.encrypted,
  };
}
