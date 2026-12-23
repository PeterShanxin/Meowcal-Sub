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
  const host = {
    addController: vi.fn(),
    removeController: vi.fn(),
    requestUpdate: vi.fn(),
    updateComplete: Promise.resolve(true),
  };
  const posting = new FeedbackPosting(host, focus);
  const post = async () => {
    posting.review(source);
    const done = posting.post();
    await vi.runAllTimersAsync();
    await done;
  };
  return { draft, sent, posting, post, source, focus };
}

/** A send that is answered later. */
function held() {
  let answer!: (reply: unknown) => void;
  const reply = new Promise<unknown>((resolve) => (answer = resolve));
  return { reply, answer };
}

describe("feedback posting", () => {
  it("shows the receipt after a lost reply and one request ID", async () => {
    const { sent, posting, post, focus } = open([...lost(1), 482]);
    await post();
    expect(posting.receipt).toEqual(receipt(482));
    expect(posting.confirming).toBe(false);
    expect(focus.mock.calls).toEqual([["stop"], ["receipt"]]);
    expect(sent).toEqual([sent[0], sent[0]]);
    await posting.post();
    expect(sent).toHaveLength(2);
  });

  it("offers another check of the same report when the outcome stays unknown", async () => {
    const { sent, posting, post, focus } = open([...lost(4), 482]);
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
    const { draft, posting, post, source } = open(lost(4));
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

  it("shows a late receipt after the content was reviewed again", async () => {
    const { reply, answer } = held();
    const { sent, posting, source } = open([reply, busy]);
    posting.review(source);
    const first = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    posting.cancel();
    await first;
    posting.review({ ...source });
    const second = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    answer(484);
    await vi.runAllTimersAsync();
    await second;
    expect(posting.receipt).toEqual(receipt(484));
    expect(sent).toHaveLength(2);
  });

  it.each(["stop", "back", "edit", "invalid", "close"])(
    "handles a receipt that arrives after %s",
    async (leave) => {
      const { reply, answer } = held();
      const { draft, posting, source } = open([reply]);
      posting.review(source);
      const done = posting.post();
      await vi.advanceTimersByTimeAsync(10);
      if (leave === "stop") posting.stop();
      else posting.cancel();
      await done;
      expect(posting.state).toBe(leave === "stop" ? "unconfirmed" : "ready");
      if (leave === "edit") draft.body = "A revised body";
      if (leave === "invalid") draft.invalid = true;
      if (leave === "close") posting.reset();
      answer(484);
      await vi.runAllTimersAsync();
      const shown = leave === "stop" || leave === "back";
      expect(posting.receipt).toEqual(shown ? receipt(484) : null);
      if (leave !== "edit") return;
      draft.body = "Fictional body";
      posting.review(source);
      expect(posting.confirming).toBe(false);
      expect(posting.receipt).toEqual(receipt(484));
    },
  );

  it("ends a waiting retry when an earlier try brings the receipt", async () => {
    const { reply, answer } = held();
    const { sent, posting, source } = open([reply, busy, 999]);
    posting.review(source);
    const first = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    posting.stop();
    await first;
    const second = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    answer(484);
    await vi.runAllTimersAsync();
    await second;
    expect(posting.receipt).toEqual(receipt(484));
    expect(posting.state).toBe("ready");
    expect(sent).toHaveLength(2);
  });

  it("sends the reviewed content and stops when the form closes", async () => {
    const { draft, sent, posting, source } = open([busy, busy, 484]);
    posting.review(source);
    const done = posting.post();
    await vi.advanceTimersByTimeAsync(10);
    draft.body = "";
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual([sent[0], sent[0]]);
    posting.reset();
    await vi.runAllTimersAsync();
    await done;
    expect(sent).toHaveLength(2);
    expect([posting.state, posting.confirming, posting.receipt]).toEqual(["ready", false, null]);
  });

  it("does not accept a reply without an issue number", async () => {
    const { posting, post } = open(Array(4).fill(0));
    await post();
    expect(posting.receipt).toBeNull();
    expect(posting.state).toBe("unconfirmed");
  });
});
