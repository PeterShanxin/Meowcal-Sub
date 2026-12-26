import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deliver, type DeliveryProgress, type Receipt } from "../../src/ui/feedback-delivery";

const receipt: Receipt = { issueNumber: 482, savedToHistory: true };
const offline = { code: "FEEDBACK_OFFLINE" };
const pending = { code: "FEEDBACK_PENDING" };
const wait = (code: string, retryAfter: number) => ({ code, retryAfter });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Play the replies in order and record when each try starts. */
function start(replies: unknown[], unconfirmed = false) {
  const began = Date.now();
  const tries: number[] = [];
  const states: DeliveryProgress[] = [];
  const stopping = new AbortController();
  const outcome = deliver({
    send: async () => {
      const reply = replies[tries.length];
      tries.push((Date.now() - began) / 1000);
      if (typeof reply === "number") {
        await new Promise((resolve) => setTimeout(resolve, reply * 1000));
        throw pending;
      }
      if (reply !== receipt) throw reply;
      return receipt;
    },
    unconfirmed,
    progress: (state) => states.push(state),
    signal: stopping.signal,
  }).catch((error: Error) => error.message);
  return { tries, states, outcome, stop: () => stopping.abort() };
}

describe("feedback delivery", () => {
  it("posts once when the first try succeeds", async () => {
    const run = start([receipt]);
    expect(await run.outcome).toBe(receipt);
    expect(run.tries).toEqual([0]);
    expect(run.states).toEqual([]);
  });

  it("recovers from an interruption without an error", async () => {
    const run = start([offline, receipt]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe(receipt);
    expect(run.tries).toEqual([0, 2]);
    expect(run.states).toEqual(["retrying"]);
  });

  it("waits as long as the receiver asks before it checks for the issue", async () => {
    const run = start([pending, wait("FEEDBACK_PENDING", 30), receipt]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe(receipt);
    expect(run.tries).toEqual([0, 2, 32]);
    expect(run.states).toEqual(["checking", "checking"]);
  });

  it("outlasts a longer interruption, then says that nothing was posted", async () => {
    const run = start(Array(9).fill(offline));
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe("FEEDBACK_OFFLINE");
    expect(run.tries).toEqual([0, 2, 8, 23, 83, 203, 503, 1103]);
  });

  it.each([
    offline,
    { code: "FEEDBACK_RATE_LIMITED" },
    { code: "FEEDBACK_REJECTED" },
    { code: "FEEDBACK_ENCRYPTION" },
    { code: "FEEDBACK_DRAFT_CHANGED" },
    { code: "ipc failure" },
  ])("stays unconfirmed when $code follows an uncertain try", async (last) => {
    const run = start([pending, ...Array(7).fill(last)]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe("FEEDBACK_PENDING");
  });

  it("keeps an earlier uncertain post unconfirmed while offline", async () => {
    const run = start(Array(8).fill(offline), true);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe("FEEDBACK_PENDING");
    expect(new Set(run.states)).toEqual(new Set(["checking"]));
  });

  it.each([
    "FEEDBACK_REJECTED",
    "FEEDBACK_BODY_TOO_LONG",
    "FEEDBACK_PAYLOAD_TOO_LARGE",
    "FEEDBACK_NOT_CONFIGURED",
  ])("does not retry %s", async (code) => {
    const run = start([Error(code), receipt]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe(code);
    expect(run.tries).toEqual([0]);
  });

  it("accepts the receiver's decision about a report after an uncertain try", async () => {
    const run = start([pending, { code: "FEEDBACK_DRAFT_EXPIRED" }]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe("FEEDBACK_DRAFT_EXPIRED");
  });

  it("retries a rate limit only when the receiver gives a short wait", async () => {
    const timed = start([wait("FEEDBACK_RATE_LIMITED", 45), receipt]);
    const untimed = start(["FEEDBACK_RATE_LIMITED", receipt]);
    const long = start([wait("FEEDBACK_RATE_LIMITED", 601), receipt]);
    await vi.runAllTimersAsync();
    expect(await timed.outcome).toBe(receipt);
    expect(timed.tries).toEqual([0, 45]);
    expect(await untimed.outcome).toBe("FEEDBACK_RATE_LIMITED");
    expect(await long.outcome).toBe("FEEDBACK_RATE_LIMITED");
    expect([untimed.tries, long.tries]).toEqual([[0], [0]]);
  });

  it("makes no further try once it is stopped", async () => {
    const waiting = start([offline, receipt]);
    const uploading = start([600, receipt]);
    const arriving = start([receipt]);
    await vi.advanceTimersByTimeAsync(1000);
    for (const run of [waiting, uploading, arriving]) run.stop();
    await vi.runAllTimersAsync();
    expect([waiting.tries, uploading.tries]).toEqual([[0], [0]]);
    expect(await waiting.outcome).toMatch(/abort/);
    expect(await uploading.outcome).toMatch(/abort/);
    expect(await arriving.outcome).toBe(receipt);
  });

  it("retries a slow upload as often as a fast one", async () => {
    const run = start([600, 75, receipt]);
    await vi.runAllTimersAsync();
    expect(await run.outcome).toBe(receipt);
    expect(run.tries).toEqual([0, 602, 683]);
  });
});
