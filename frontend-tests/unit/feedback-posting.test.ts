import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Receipt } from "../../src/ui/feedback-delivery";
import { Attempts, FeedbackPosting, type Attempt } from "../../src/ui/feedback-posting";

const receipt = (issueNumber: number): Receipt => ({ issueNumber, savedToHistory: true });
const lost = (tries: number) => Array<unknown>(tries).fill("FEEDBACK_PENDING");
const busy = { code: "FEEDBACK_PENDING", retryAfter: 30 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A draft whose sends take the replies in order. */
function open(replies: unknown[]) {
  const draft = { body: "Fictional body", invalid: false };
  const attempts = new Attempts();
  const sent: Array<{ id: string; body: string }> = [];
  const source = {
    report: () => {
      if (draft.invalid) throw Error("FEEDBACK_REFERENCE");
      const { body } = draft;
      const attempt = attempts.of([body]);
      return {
        attempt,
        send: async () => {
          sent.push({ id: attempt.requestId, body });
          const reply = await replies[sent.length - 1];
          if (typeof reply === "number") return receipt(reply);
          throw reply;
        },
      };
    },
    refuse: (attempt: Attempt) => attempts.refuse(attempt),
  };
  const focus = vi.fn();
  const host = { requestUpdate: vi.fn(), updateComplete: Promise.resolve(true) };
  const posting = new FeedbackPosting(host, focus);
  const post = async () => {
    posting.review(source);
    const done = posting.post();
    await vi.runAllTimersAsync();
    await done;
  };
  return { draft, sent, posting, post, source, focus };
}

describe("feedback posting", () => {
  it("shows the receipt after a lost reply and one request ID", async () => {
    const { sent, posting, post, focus } = open([...lost(1), 482]);
    await post();
    expect(posting.receipt).toEqual(receipt(482));
    expect(posting.confirming).toBe(false);
    expect(focus.mock.calls).toEqual([["leave"], ["receipt"]]);
    expect(sent).toEqual([sent[0], sent[0]]);
    await posting.post();
    expect(sent).toHaveLength(2);
  });

  it("offers another check of the same report when the outcome stays unknown", async () => {
    const { sent, posting, post, focus } = open([...lost(8), 482]);
    await post();
    expect(posting.state).toBe("unconfirmed");
    expect(posting.message).toMatch(/^Could not confirm/);
    expect(focus).toHaveBeenLastCalledWith("answer");
    posting.cancel();
    expect(posting.confirming).toBe(false);
    await post();
    expect(posting.receipt).toEqual(receipt(482));
    expect(new Set(sent.map(({ id }) => id)).size).toBe(1);
  });

  it("keeps an unconfirmed report apart from its revision", async () => {
    const { draft, posting, post, source } = open(lost(8));
    await post();
    for (const [body, state] of [
      ["A revised body", "ready"],
      ["Fictional body", "unconfirmed"],
    ]) {
      posting.cancel();
      draft.body = body;
      posting.review(source);
      expect(posting.state).toBe(state);
    }
  });

  it("gives revised content its own ID and the original content its first ID", async () => {
    const { draft, sent, posting, post } = open(Array(3).fill("FEEDBACK_RATE_LIMITED"));
    for (const body of ["First", "Second", "First"]) {
      draft.body = body;
      await post();
      expect(posting.state).toBe("failed");
      posting.cancel();
    }
    expect(sent[2]).toEqual(sent[0]);
    expect(sent[1].id).not.toBe(sent[0].id);
  });

  it("starts a new request after the receiver refuses the ID", async () => {
    const { sent, posting, post } = open([{ code: "FEEDBACK_DRAFT_EXPIRED" }, 483]);
    await post();
    expect(posting.state).toBe("failed");
    await posting.post();
    expect(posting.receipt).toEqual(receipt(483));
    expect(sent[0].id).not.toBe(sent[1].id);
  });

  it("asks for a change instead of another try when the same report would fail again", async () => {
    const { sent, posting, post } = open(["FEEDBACK_BODY_TOO_LONG"]);
    await post();
    expect(posting.state).toBe("refused");
    expect(posting.message).toMatch(/Shorten the body/);
    await posting.post();
    expect(sent).toHaveLength(1);
  });

  it("cannot be left while it is on its way, and ends without the form", async () => {
    const { draft, sent, posting, source } = open([busy, busy, 484]);
    posting.review(source);
    const done = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    posting.cancel();
    expect([posting.confirming, posting.state]).toEqual([true, "checking"]);
    expect(posting.post()).toBe(done);
    draft.body = "";
    await vi.runAllTimersAsync();
    await done;
    expect(sent).toEqual([sent[0], sent[0], sent[0]]);
    expect(posting.receipt).toEqual(receipt(484));
  });

  it("stops without an outcome, unless the report has already arrived", async () => {
    let arrive!: (issue: number) => void;
    const { sent, posting, source } = open([busy, new Promise((resolve) => (arrive = resolve))]);
    posting.review(source);
    const done = posting.post();
    await vi.advanceTimersByTimeAsync(30_000);
    posting.stop();
    arrive(485);
    await done;
    expect(sent).toHaveLength(2);
    expect(posting.receipt).toEqual(receipt(485));
  });

  it("does not accept a reply without an issue number", async () => {
    const { posting, post } = open(Array(8).fill(0));
    await post();
    expect(posting.receipt).toBeNull();
    expect(posting.state).toBe("unconfirmed");
  });
});
