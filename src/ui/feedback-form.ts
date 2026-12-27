import { FeedbackDraft } from "./feedback-draft";
import type { FeedbackPreview } from "./feedback-model";
import type { FeedbackPosting } from "./feedback-posting";

/** What one open form holds. It exists only in memory. */
export class FeedbackForm {
  readonly draft: FeedbackDraft;
  preview: FeedbackPreview | null = null;

  constructor(
    code: string | null,
    readonly posting: FeedbackPosting,
  ) {
    this.draft = new FeedbackDraft(code);
  }
}
