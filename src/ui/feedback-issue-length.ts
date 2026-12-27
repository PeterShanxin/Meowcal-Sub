import type { FeedbackDraft } from "./feedback-draft";
import type { FeedbackPreview } from "./feedback-model";
import type { DraftFile } from "./feedback-files";
import {
  attachmentMarkdown,
  MAX_ISSUE_BODY,
  publicIssueBody,
} from "../../services/feedback/markdown-contract.mjs";
import { indexReferences } from "./feedback-wire-markdown";

// The receiver assigns 32 hexadecimal characters to every public file ID.
const fileId = "0".repeat(32);
// Request IDs always have this length.
const requestId = "00000000-0000-4000-8000-000000000000";

export function checkedDescription(
  draft: Pick<FeedbackDraft, "body" | "basic" | "encrypted">,
  files: DraftFile[],
  preview: FeedbackPreview,
) {
  const { encrypted } = draft;
  const description = indexReferences(draft.body.trim(), files);
  const markdown = attachmentMarkdown(
    description,
    files.map(({ publicFile }) => publicFile!),
    preview.receiverOrigin,
    files.map(() => fileId),
  );
  if (markdown === null) throw Error("FEEDBACK_REFERENCE");
  const body = publicIssueBody(markdown, {
    basic: draft.basic,
    attached: encrypted > 0,
    encrypted,
    id: requestId,
    version: preview.version,
    windows: preview.windows,
  });
  if ([...body].length > MAX_ISSUE_BODY) throw Error("FEEDBACK_BODY_TOO_LONG");
  return description;
}
