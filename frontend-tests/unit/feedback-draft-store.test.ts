import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftStore, type DraftSnapshot } from "../../src/ui/feedback-draft-store";

interface Saved {
  slot: string;
  draft: unknown;
  files: string[];
  added: Array<{ digest: string; size: number }>;
}

/** The app side of the store: one document and its files for each slot. */
const slots = new Map<string, { draft: unknown; files: Map<string, Uint8Array | null> }>();
const saves: Saved[] = [];
let failure = "";
let room = true;

const parse = (buffer: ArrayBuffer) => {
  const length = new DataView(buffer).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + length)));
  return { header, data: new Uint8Array(buffer.slice(4 + length)) };
};

async function invoke(command: string, args: { slot: string } | ArrayBuffer) {
  if (failure) throw failure;
  if (args instanceof ArrayBuffer) {
    const { header, data } = parse(args) as { header: Saved; data: Uint8Array };
    if (!room && header.added.length) throw "FEEDBACK_DRAFT_UNAVAILABLE";
    saves.push(header);
    const known = slots.get(header.slot)?.files;
    const files = new Map<string, Uint8Array | null>();
    let offset = 0;
    for (const { digest, size } of header.added) {
      files.set(digest, data.slice(offset, offset + size));
      offset += size;
    }
    for (const digest of header.files) {
      if (files.has(digest)) continue;
      const bytes = known?.get(digest);
      if (!bytes) throw "FEEDBACK_DRAFT_FILE_MISSING";
      files.set(digest, bytes);
    }
    slots.set(header.slot, { draft: header.draft, files });
    return;
  }
  if (command === "feedback_draft_discard") return void slots.delete(args.slot);
  const slot = slots.get(args.slot);
  if (!slot) return new ArrayBuffer(0);
  const files = [...slot.files].map(([digest, bytes]) => ({ digest, size: bytes?.length ?? null }));
  const header = new TextEncoder().encode(JSON.stringify({ draft: slot.draft, files }));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, header.length);
  const bytes = [...slot.files.values()].filter((file) => file !== null);
  return new Blob([length, header, ...(bytes as BlobPart[])]).arrayBuffer();
}

beforeEach(() => {
  slots.clear();
  saves.length = 0;
  failure = "";
  room = true;
  vi.stubGlobal("window", { TauriBridge: { invoke } });
});
afterEach(() => vi.unstubAllGlobals());

const note = () => new File(["Fictional note"], "note.txt", { type: "text/plain" });
const scene = () => new File(["Fictional scene"], "screenshot-1.png", { type: "image/png" });

function snapshot(change: Partial<DraftSnapshot> = {}): DraftSnapshot {
  return {
    fields: {
      type: "translation",
      title: "Moonrise 月出",
      body: "![Screenshot 1](attachment:0)",
      basic: false,
      runtime: true,
      diagnostics: true,
      nextId: 2,
      screenshots: 1,
    },
    files: [
      { id: 0, inline: true, encrypted: false, original: scene() },
      { id: 1, inline: false, encrypted: true, original: note() },
    ],
    reports: [],
    ...change,
  };
}

const report = (requestId: string, publicFiles = [scene()]) => ({
  identity: { requestId, draft: "content", version: "0.18.1", encrypted: 2 },
  content: {
    type: "translation",
    title: "Moonrise",
    description: "Text",
    basic: true,
    publicFiles,
    privateFiles: [note()],
  },
});

const text = (file: File | undefined) => file?.text();

describe("feedback draft store", () => {
  it("restores the text, the files and who may see them", async () => {
    await new DraftStore("general").save(snapshot());
    const restored = await new DraftStore("general").load();
    expect(restored!.fields).toEqual(snapshot().fields);
    const [image, attachment] = restored!.files;
    expect(image).toMatchObject({ id: 0, inline: true, encrypted: false });
    expect(attachment).toMatchObject({ id: 1, inline: false, encrypted: true, name: "note.txt" });
    expect(image.original).toMatchObject({ name: "screenshot-1.png", type: "image/png" });
    expect(await text(image.original)).toBe("Fictional scene");
    expect(await text(attachment.original)).toBe("Fictional note");
    expect(await new DraftStore("error").load()).toBeNull();
  });

  it("sends each file once", async () => {
    const first = new DraftStore("general");
    await first.save(snapshot());
    await first.save(snapshot({ files: snapshot().files.slice(1) }));
    const reopened = new DraftStore("general");
    await reopened.load();
    await reopened.save(snapshot({ files: snapshot().files.slice(1) }));
    expect(saves.map((save) => save.added.length)).toEqual([2, 0, 0]);
    expect(saves.map((save) => save.files.length)).toEqual([2, 1, 1]);
  });

  it("stores equal files once", async () => {
    const files = [0, 1].map((id) => ({ id, inline: false, encrypted: true, original: note() }));
    const store = new DraftStore("general");
    await store.save(snapshot({ files, reports: [report("a", [note()])] }));
    expect(saves[0].files).toHaveLength(1);
    const restored = await store.load();
    expect(restored!.files.map(({ id }) => id)).toEqual([0, 1]);
  });

  it("sends the files again when the saved copy is gone", async () => {
    const store = new DraftStore("general");
    await store.save(snapshot());
    slots.clear();
    await store.save(snapshot());
    expect(saves.map((save) => save.added.length)).toEqual([2, 0, 2]);
    expect((await store.load())!.files.every((file) => file.original)).toBe(true);
  });

  it("names a file that could not be read and keeps the rest", async () => {
    const store = new DraftStore("general");
    await store.save(snapshot());
    const { files } = slots.get("general")!;
    files.set([...files.keys()][0], null);
    const [image, attachment] = (await store.load())!.files;
    expect(image).toMatchObject({ name: "screenshot-1.png", original: undefined });
    expect(await text(attachment.original)).toBe("Fictional note");
  });

  it("keeps the newest unconfirmed reports with their identity and public files", async () => {
    const store = new DraftStore("general");
    await store.save(
      snapshot({ files: [], reports: ["a", "b", "c", "d"].map((id) => report(id)) }),
    );
    const { reports } = (await store.load())!;
    expect(reports.map(({ identity }) => identity.requestId)).toEqual(["b", "c", "d"]);
    expect(reports[0].identity).toEqual({ ...report("b").identity, incomplete: false });
    const { publicFiles, privateFiles, ...content } = reports[0].content;
    expect(content).toEqual({
      type: "translation",
      title: "Moonrise",
      description: "Text",
      basic: true,
    });
    expect(publicFiles[0]).toMatchObject({ name: "screenshot-1.png", type: "image/png" });
    expect(await text(publicFiles[0])).toBe("Fictional scene");
    expect(privateFiles).toHaveLength(1);
  });

  it("keeps what identifies a report when its files are gone", async () => {
    const store = new DraftStore("general");
    await store.save(snapshot({ files: [], reports: [report("a"), report("b", [])] }));
    const { files } = slots.get("general")!;
    for (const digest of files.keys()) files.set(digest, null);
    for (const again of [false, true]) {
      const { fields, reports } = (await store.load())!;
      const known = reports.map(({ identity }) => [identity.requestId, identity.incomplete]);
      expect(known).toEqual([
        ["a", true],
        ["b", false],
      ]);
      expect(reports[1].content.privateFiles).toEqual([]);
      if (!again) await store.save({ fields, files: [], reports });
    }
  });

  it("keeps the text and the reports when there is no room for a new file", async () => {
    const store = new DraftStore("general");
    const [image] = snapshot().files;
    await store.save(snapshot({ files: [image] }));
    room = false;
    const { fields } = snapshot();
    const change = { fields: { ...fields, title: "Later" }, reports: [report("a", [note()])] };
    await expect(store.save(snapshot(change))).rejects.toBe("FEEDBACK_DRAFT_UNAVAILABLE");
    const restored = (await new DraftStore("general").load())!;
    expect(restored.fields.title).toBe("Later");
    expect(restored.files.map((file) => !!file.original)).toEqual([true, false]);
    expect(restored.reports[0].identity).toMatchObject({ requestId: "a", incomplete: true });
  });

  it("keeps the room that is left for files that are already saved", async () => {
    const store = new DraftStore("general");
    const [image, attachment] = snapshot().files;
    await store.save(snapshot({ files: [image] }));
    room = false;
    for (let tries = 0; tries < 2; tries++)
      await store.save(snapshot({ files: [image, attachment] })).catch(() => {});
    const { files } = (await store.load())!;
    expect(files.map((file) => !!file.original)).toEqual([true, false]);
  });

  it("remembers the receipt of an earlier version", async () => {
    const store = new DraftStore("general");
    const receipt = { issueNumber: 482, savedToHistory: true };
    await store.save(snapshot({ reports: [{ ...report("a", []), receipt }] }));
    expect((await store.load())!.reports[0].receipt).toEqual(receipt);
  });

  it("finishes in order, so a form that reopens sees the last change", async () => {
    const store = new DraftStore("general");
    const { fields } = snapshot();
    void store.save(snapshot());
    void store.save(snapshot({ fields: { ...fields, title: "Last" } }));
    expect((await new DraftStore("general").load())!.fields.title).toBe("Last");
    void store.save(snapshot());
    void store.discard();
    expect(await new DraftStore("general").load()).toBeNull();
  });

  it("reports a failure and works again afterwards", async () => {
    const store = new DraftStore("general");
    failure = "FEEDBACK_DRAFT_UNAVAILABLE";
    await expect(store.save(snapshot())).rejects.toBe(failure);
    await expect(store.discard()).rejects.toBe(failure);
    await expect(store.load()).rejects.toBe(failure);
    failure = "";
    await store.save(snapshot());
    expect((await store.load())!.files).toHaveLength(2);
  });
});
