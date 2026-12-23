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
  stop: AbortSignal;
}

// The receiver takes six uploads a minute from one address. It looks for an issue
// that it may have created only after 30 seconds, and it sends that time with a 503.
const retryDelays = [2, 6, 15];
const longestWait = 60;
const retryWindow = 180;

const temporary = new Set(["FEEDBACK_OFFLINE", "FEEDBACK_PENDING", "FEEDBACK_RATE_LIMITED"]);
/** The receiver decided about this exact report and did not post it. */
const refusals = new Set([
  "FEEDBACK_DRAFT_CHANGED",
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
export async function deliver({ send, unconfirmed, progress, stop }: Delivery): Promise<Receipt> {
  const started = Date.now();
  const stopped = new Promise<never>((_, reject) =>
    stop.addEventListener("abort", () => reject(Error("FEEDBACK_STOPPED")), { once: true }),
  );
  stopped.catch(() => {});
  // Only a decision about this report settles an earlier uncertain try.
  const result = (code: string) =>
    Error(unconfirmed && !refusals.has(code) ? "FEEDBACK_PENDING" : code);
  for (let retry = 0; ; retry++) {
    let code: string;
    let retryAfter: number | undefined;
    try {
      return await Promise.race([send(), stopped]);
    } catch (error) {
      ({ code, retryAfter } = failure(error));
    }
    // The interrupted try can still reach the receiver.
    if (code === "FEEDBACK_STOPPED") throw Error("FEEDBACK_PENDING");
    if (code === "FEEDBACK_PENDING") unconfirmed = true;
    const wait = Math.max(retryDelays[retry] ?? Infinity, retryAfter ?? 0);
    if (
      !temporary.has(code) ||
      (code === "FEEDBACK_RATE_LIMITED" && retryAfter === undefined) ||
      wait > longestWait ||
      (Date.now() - started) / 1000 + wait > retryWindow
    )
      throw result(code);
    progress(unconfirmed ? "checking" : "retrying");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pause = new Promise((resolve) => (timer = setTimeout(resolve, wait * 1000)));
      await Promise.race([pause, stopped]);
    } catch {
      throw result(code);
    } finally {
      clearTimeout(timer);
    }
  }
}
