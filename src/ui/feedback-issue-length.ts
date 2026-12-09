import type { FeedbackDraft } from "./feedback-draft";
import type { FeedbackPreview } from "./feedback-model";
import type { DraftFile } from "./feedback-files";
import { publicText } from "./feedback-markdown";
import { indexReferences } from "./feedback-wire-markdown";

const diagnosticsUrl =
  "https://github.com/PeterShanxin/Meowcal-Sub/actions/workflows/open-feedback.yml";

export function checkedDescription(
  draft: Pick<FeedbackDraft, "body" | "basic" | "encrypted" | "requestId">,
  files: DraftFile[],
  preview: FeedbackPreview,
) {
  const { encrypted, requestId } = draft;
  const { description, occurrences, imageReferences } = indexReferences(draft.body.trim(), files);
  let length = [...publicText(description)].length;
  const list: string[] = [];
  for (const [i, entry] of files.entries()) {
    const file = entry.publicFile!;
    const urlLength =
      preview.receiverOrigin.length +
      "/v1/files/".length +
      32 +
      1 +
      3 * new TextEncoder().encode(file.name).length;
    length += occurrences[i] * (urlLength - `attachment:${i}`.length);
    if (!(imageReferences.has(i) && file.type.startsWith("image/"))) {
      const label = publicText(file.name)
        .replaceAll("&", "&amp;")
        .replace(/[\\!`#()*+.[\]_^~|-]/g, "\\$&");
      list.push(`- [${label}]() (${file.size} bytes)`);
      length += urlLength;
    }
  }
  const sections = [];
  if (list.length) sections.push(list.join("\n"));
  if (draft.basic) sections.push("App version: `" + preview.version + "` · " + preview.windows);
  if (encrypted)
    sections.push(
      `[Encrypted diagnostics (maintainers only)](${diagnosticsUrl}) (${encrypted} ${encrypted === 1 ? "item" : "items"})`,
    );
  sections.push("Feedback reference: `" + requestId + "`");
  for (const section of sections) length += 2 + [...section].length;
  if (length > 65536) throw Error("FEEDBACK_BODY_TOO_LONG");
  return description;
}
