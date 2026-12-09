// Receiver errors carry a delay only when it supplied Retry-After.
export function feedbackFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const [code, seconds] = message.split(":");
  const temporary = code === "FEEDBACK_PENDING" || code === "FEEDBACK_OFFLINE";
  const retryAfter = temporary && seconds !== undefined ? Number(seconds) * 1000 : 0;
  return { code, temporary, retryAfter };
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function postWithRetry<T>(
  post: () => Promise<T>,
  retrying: () => void,
  wait = defaultWait,
): Promise<T> {
  const backoff = [750, 1500];
  let spent = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await post();
    } catch (error) {
      const { code, temporary, retryAfter } = feedbackFailure(error);
      const delay = Math.max(backoff[attempt] ?? 0, retryAfter);
      if (
        !temporary ||
        attempt === backoff.length ||
        !Number.isFinite(delay) ||
        spent + delay > 30_000
      )
        throw error instanceof Error ? error : Error(code);
      retrying();
      await wait(delay);
      spent += delay;
    }
  }
}

export function needsFreshFeedbackId(code: string): boolean {
  return code === "FEEDBACK_DRAFT_CHANGED" || code === "FEEDBACK_DRAFT_EXPIRED";
}
