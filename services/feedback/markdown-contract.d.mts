export function rewriteReferences(
  text: string,
  destination: (id: number, image: boolean) => string | null,
): string | null;

export const MAX_ISSUE_BODY: number;
export function publicText(text: string): string;
export function attachmentMarkdown(
  description: string,
  attachments: ReadonlyArray<{ name: string; type: string; size: number }>,
  origin: string,
  ids: readonly string[],
): string | null;
export function publicIssueBody(
  markdown: string,
  report: {
    basic: boolean;
    attached: boolean;
    encrypted: number;
    id: string;
    version: string;
    windows: string;
  },
): string;
