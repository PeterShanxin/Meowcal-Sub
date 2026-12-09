import { describe, expect, it, vi } from "vitest";
import { postWithRetry } from "../../src/ui/feedback-retry";

describe("feedback retry policy", () => {
  it("recovers a temporary failure before surfacing it", async () => {
    const send = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error("FEEDBACK_OFFLINE"))
      .mockResolvedValueOnce(42);
    const wait = vi.fn(async (_: number) => {});
    const status = vi.fn();
    await expect(postWithRetry(send, status, wait)).resolves.toBe(42);
    expect(send).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(750);
  });

  it("waits for the receiver recovery window without retrying repeatedly during it", async () => {
    const send = vi.fn<() => Promise<number>>().mockRejectedValue(new Error("FEEDBACK_PENDING:30"));
    const wait = vi.fn(async (_: number) => {});
    await expect(postWithRetry(send, () => {}, wait)).rejects.toThrow("FEEDBACK_PENDING");
    expect(send).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledExactlyOnceWith(30_000);
  });

  it("does not auto-retry a permanent rejection or a long backoff", async () => {
    for (const code of [
      "FEEDBACK_BODY_TOO_LONG",
      "FEEDBACK_RATE_LIMITED",
      "FEEDBACK_PENDING:120",
    ]) {
      const send = vi.fn<() => Promise<number>>().mockRejectedValue(new Error(code));
      const wait = vi.fn(async (_: number) => {});
      await expect(postWithRetry(send, () => {}, wait)).rejects.toThrow(code.split(":")[0]);
      expect(send).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
    }
  });

  it("stops after two short retries", async () => {
    const send = vi.fn<() => Promise<number>>().mockRejectedValue(new Error("FEEDBACK_OFFLINE"));
    const wait = vi.fn(async (_: number) => {});
    await expect(postWithRetry(send, () => {}, wait)).rejects.toThrow("FEEDBACK_OFFLINE");
    expect(send).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[750], [1500]]);
  });
});
