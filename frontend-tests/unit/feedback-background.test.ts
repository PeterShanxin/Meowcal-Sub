import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackgroundReports } from "../../src/ui/feedback-background";

const offline = { code: "FEEDBACK_OFFLINE" };
const receipt = { issueNumber: 482, savedToHistory: true };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The app starts with these reports left behind. Every report takes its own replies in order. */
function start(left: Record<string, unknown[]> | null) {
  const calls: string[] = [];
  const invoke = async (command: string, args?: { requestId?: string; requestIds?: string[] }) => {
    const id = args?.requestId ?? args?.requestIds?.join();
    calls.push([command.replace("feedback_", ""), id].filter(Boolean).join(" "));
    if (command === "feedback_pending") {
      if (!left) throw Error("unavailable");
      return Object.keys(left).map((id) => ({ requestId: id, title: `Report ${id}` }));
    }
    if (command !== "feedback_resume") return undefined;
    const reply = await left![id!].shift();
    if (reply !== receipt) throw reply;
    return reply;
  };
  vi.stubGlobal("window", { TauriBridge: { invoke } });
  const reports = new BackgroundReports(vi.fn());
  return { reports, calls, resumed: reports.resume() };
}

describe("feedback in the background", () => {
  it("goes on with every report that a closed app left behind", async () => {
    const { reports, calls, resumed } = start({ a: [offline, receipt], b: [receipt] });
    await resumed;
    expect(reports.waiting.map(({ title }) => title)).toEqual(["Report a", "Report b"]);
    await vi.runAllTimersAsync();
    expect(reports.waiting).toEqual([]);
    expect(calls).toEqual(["pending", "resume a", "resume b", "resume a"]);
  });

  it("removes a cancelled report from the computer and does not try it again", async () => {
    const { reports, calls, resumed } = start({ a: [offline, receipt] });
    await resumed;
    await vi.advanceTimersByTimeAsync(1000);
    await reports.cancel(reports.waiting[0]);
    await vi.runAllTimersAsync();
    expect(reports.waiting).toEqual([]);
    // The second removal covers a copy written while the first try was on its way.
    expect(calls).toEqual(["pending", "resume a", "withdraw a", "withdraw a"]);
  });

  it("does nothing where no reports can be read", async () => {
    const { reports, resumed } = start(null);
    await resumed;
    expect(reports.waiting).toEqual([]);
  });
});
