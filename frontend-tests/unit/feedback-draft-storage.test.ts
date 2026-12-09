import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DraftStorage,
  packDraft,
  unpackDraft,
  type RestoredDraft,
} from "../../src/ui/feedback-draft-storage";

afterEach(() => vi.unstubAllGlobals());

describe("local feedback draft", () => {
  const draft: RestoredDraft = {
    requestId: crypto.randomUUID(),
    type: "translation",
    title: "Fictional title",
    body: "Markdown ![example](attachment:4)",
    basic: true,
    files: [
      { id: 1, original: new File(["private"], "private.txt"), encrypted: true, inline: false },
      {
        id: 4,
        original: new File(["original"], "example.jpg", { type: "image/jpeg" }),
        publicFile: new File(["normalized"], "example.png", { type: "image/png" }),
        encrypted: false,
        inline: true,
      },
    ],
  };

  it("keeps the request identity and per-file visibility without adding diagnostics", async () => {
    const restored = unpackDraft(await packDraft(draft).arrayBuffer())!;
    expect(restored).toMatchObject({
      title: draft.title,
      requestId: draft.requestId,
      body: draft.body,
      basic: true,
    });
    expect(restored.files.map(({ id, encrypted, inline }) => [id, encrypted, inline])).toEqual([
      [1, true, false],
      [4, false, true],
    ]);
    expect(await restored.files[0].original.text()).toBe("private");
    expect(await restored.files[1].publicFile?.text()).toBe("normalized");
    expect(restored.files[1].original.name).toBe("example.jpg");
    expect(restored.files[1].original.type).toBe("image/jpeg");
    expect(await restored.files[1].original.text()).toBe("original");
    expect(Object.keys(restored)).not.toContain("selected");
  });
  it("rejects corrupt, truncated or out-of-bound data", async () => {
    const packed = await packDraft(draft).arrayBuffer();
    expect(() => unpackDraft(packed.slice(0, -1))).toThrow();
    expect(() => unpackDraft(packed.slice(0, 3))).toThrow();
    expect(unpackDraft(new ArrayBuffer(0))).toBeNull();
  });
  it("flushes only the latest edit and clears saved data explicitly", async () => {
    let saved = new ArrayBuffer(0);
    const invoke = vi.fn((command: string, data?: ArrayBuffer) => {
      if (command === "feedback_draft_save" && data) saved = data.slice(0);
      return Promise.resolve(saved);
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const report = vi.fn();
    const storage = new DraftStorage(report);
    storage.queue({ ...draft, title: "older" });
    storage.queue({ ...draft, title: "latest" });
    expect((await storage.read())?.title).toBe("latest");
    expect(invoke.mock.calls.filter(([command]) => command === "feedback_draft_save")).toHaveLength(
      1,
    );
    storage.queue(null);
    await storage.flush();
    expect(await storage.read()).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });
});
