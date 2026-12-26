export interface Receipt {
  issueNumber: number;
  savedToHistory: boolean;
}

/** `checking` replaces `retrying` once the receiver may already have the report. */
export type DeliveryProgress = "retrying" | "checking";

interface Delivery {
  send(): Promise<Receipt>;
  /** An earlier try of the same content may have posted it. */
  unconfirmed: boolean;
  progress(state: DeliveryProgress): void;
  /** Ends the tries. A try on its way still settles. */
  signal: AbortSignal;
}

// The receiver takes six uploads a minute from one address. It looks for an issue
// that it may have created only after 30 seconds, and it sends that time with a 503.
// The first tries recover from a short interruption, the later ones from about 18 minutes.
const retryDelays = [2, 6, 15, 60, 120, 300, 600];
const longestWait = 600;

const temporary = new Set(["FEEDBACK_OFFLINE", "FEEDBACK_PENDING", "FEEDBACK_RATE_LIMITED"]);
/** The same report can still be posted. Rust keeps its copy only after these. */
export const isTemporary = (code: string) => temporary.has(code);
/** The receiver has this report and did not post it. A 409 says nothing about an earlier post. */
const refusals = new Set([
  "FEEDBACK_DRAFT_EXPIRED",
  "FEEDBACK_BODY_TOO_LONG",
  "FEEDBACK_PAYLOAD_TOO_LARGE",
]);

export function failure(error: unknown): { code: string; retryAfter?: number } {
  if (error instanceof Error) return { code: error.message };
  if (typeof error === "object" && error !== null && "code" in error)
    return error as { code: string; retryAfter?: number };
  return { code: String(error) };
}

/** Send one confirmed report and retry temporary failures. Rejects with the final code. */
export async function deliver(delivery: Delivery): Promise<Receipt> {
  const { send, progress, signal } = delivery;
  let { unconfirmed } = delivery;
  for (let retry = 0; ; retry++) {
    let code: string;
    let retryAfter: number | undefined;
    try {
      return await send();
    } catch (error) {
      ({ code, retryAfter } = failure(error));
    }
    signal.throwIfAborted();
    if (code === "FEEDBACK_PENDING") unconfirmed = true;
    const wait = Math.max(retryDelays[retry] ?? Infinity, retryAfter ?? 0);
    if (
      !temporary.has(code) ||
      (code === "FEEDBACK_RATE_LIMITED" && retryAfter === undefined) ||
      wait > longestWait
    )
      // Only a decision about this report settles an earlier uncertain try.
      throw Error(unconfirmed && !refusals.has(code) ? "FEEDBACK_PENDING" : code);
    progress(unconfirmed ? "checking" : "retrying");
    await new Promise((resolve) => {
      setTimeout(resolve, wait * 1000);
      signal.addEventListener("abort", resolve, { once: true });
    });
    signal.throwIfAborted();
  }
}
