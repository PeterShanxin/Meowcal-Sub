import { failure } from "./feedback-delivery";

const feedbackErrors: Record<string, string> = {
  FEEDBACK_BODY_LENGTH: "Use at most 10,000 characters in the body.",
  FEEDBACK_NOT_CONFIGURED: "Feedback delivery is unavailable in this build.",
  FEEDBACK_RATE_LIMITED: "Too many reports were sent recently. Please try again later.",
  FEEDBACK_OFFLINE: "Your feedback has not been posted. Check your connection, then try again.",
  FEEDBACK_BODY_TOO_LONG:
    "The GitHub issue would exceed 65,536 characters. Shorten the body or remove public files.",
  FEEDBACK_PAYLOAD_TOO_LARGE: "The feedback upload is too large. Remove a file and send again.",
  FEEDBACK_DRAFT_CHANGED:
    "This report does not match its earlier upload. Try again to post it as a new one.",
  FEEDBACK_DRAFT_EXPIRED: "The earlier upload expired and was not posted. Try again.",
  FEEDBACK_PENDING:
    "Could not confirm whether your feedback was posted. Trying again will not post it twice.",
  FEEDBACK_EARLIER_NOT_POSTED: "The earlier version was not posted.",
  FEEDBACK_FILE_NAME: "Use a filename of up to 120 characters without path or control characters.",
  FEEDBACK_FILE_TYPE: "Could not prepare this image for public posting.",
  FEEDBACK_FILE_READ: "Could not read the attachment.",
  FEEDBACK_PUBLIC_COUNT: "Choose up to 8 public files, including inline screenshots.",
  FEEDBACK_PUBLIC_FILE_SIZE: "Each public file must be nonempty and at most 10 MiB.",
  FEEDBACK_PUBLIC_TOTAL: "Public files must total at most 20 MiB.",
  FEEDBACK_PRIVATE_COUNT: "Choose up to 64 encrypted items.",
  FEEDBACK_TOO_LARGE: "The encrypted archive exceeds 16 MiB. Remove an item.",
  FEEDBACK_REFERENCE: "A Markdown attachment reference is missing or private.",
};

export function feedbackError(error: unknown) {
  return (
    feedbackErrors[failure(error).code] ??
    "Your feedback could not be posted. Your draft is still here."
  );
}

const retryable = new Set([
  "FEEDBACK_OFFLINE",
  "FEEDBACK_PENDING",
  "FEEDBACK_RATE_LIMITED",
  "FEEDBACK_DRAFT_CHANGED",
  "FEEDBACK_DRAFT_EXPIRED",
]);

/** Whether the same report can succeed later. */
export function canRetry(code: string) {
  return retryable.has(code);
}
