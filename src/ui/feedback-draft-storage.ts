import { feedbackTypes, type FeedbackType } from "./feedback-model";
import type { DraftFile } from "./feedback-files";

interface DraftHeader {
  version: 1;
  requestId: string;
  type: FeedbackType | "";
  title: string;
  body: string;
  basic: boolean;
  files: Array<{
    id: number;
    name: string;
    mime: string;
    size: number;
    inline: boolean;
    encrypted: boolean;
  }>;
}

export type RestoredDraft = Omit<DraftHeader, "version" | "files"> & { files: DraftFile[] };
const maxHeader = 128 * 1024;
const maxData = 36 * 1024 * 1024;
const maxFiles = 64 + 8;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function packDraft(draft: RestoredDraft): Blob {
  if (!draft.title && !draft.body && !draft.files.length) return new Blob();
  const values = draft.files.map((file) => {
    const data = file.encrypted ? file.original : file.publicFile;
    if (!data) throw Error("FEEDBACK_LOCAL_STORAGE");
    return {
      data,
      meta: {
        id: file.id,
        name: data.name,
        mime: data.type,
        size: data.size,
        inline: file.inline,
        encrypted: file.encrypted,
      },
    };
  });
  const header: DraftHeader = {
    version: 1,
    requestId: draft.requestId,
    type: draft.type,
    title: draft.title,
    body: draft.body,
    basic: draft.basic,
    files: values.map((file) => file.meta),
  };
  const metadata = new TextEncoder().encode(JSON.stringify(header));
  if (metadata.byteLength > maxHeader || values.reduce((n, f) => n + f.data.size, 0) > maxData)
    throw Error("FEEDBACK_LOCAL_STORAGE");
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, metadata.byteLength);
  return new Blob([prefix, metadata, ...values.map((file) => file.data)]);
}

export function unpackDraft(buffer: ArrayBuffer): RestoredDraft | null {
  if (!buffer.byteLength) return null;
  const size = new DataView(buffer).getUint32(0);
  if (size > maxHeader || 4 + size > buffer.byteLength) throw Error("FEEDBACK_LOCAL_STORAGE");
  const h = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + size))) as DraftHeader;
  if (
    h.version !== 1 ||
    !uuidV4.test(h.requestId) ||
    (h.type !== "" && !Object.hasOwn(feedbackTypes, h.type)) ||
    typeof h.title !== "string" ||
    h.title.length > 240 ||
    typeof h.body !== "string" ||
    h.body.length > 20_000 ||
    typeof h.basic !== "boolean" ||
    !Array.isArray(h.files) ||
    h.files.length > maxFiles
  )
    throw Error("FEEDBACK_LOCAL_STORAGE");
  let at = 4 + size;
  const seen = new Set<number>();
  const files = h.files.map((meta): DraftFile => {
    if (
      !Number.isSafeInteger(meta.id) ||
      meta.id < 0 ||
      meta.id > 100_000 ||
      seen.has(meta.id) ||
      typeof meta.name !== "string" ||
      typeof meta.mime !== "string" ||
      typeof meta.encrypted !== "boolean" ||
      typeof meta.inline !== "boolean" ||
      (meta.inline && meta.encrypted) ||
      !Number.isSafeInteger(meta.size) ||
      meta.size < 0 ||
      meta.size > 16 * 1024 * 1024 ||
      at + meta.size > buffer.byteLength
    )
      throw Error("FEEDBACK_LOCAL_STORAGE");
    seen.add(meta.id);
    const data = new File([buffer.slice(at, at + meta.size)], meta.name, { type: meta.mime });
    at += meta.size;
    return {
      id: meta.id,
      original: data,
      publicFile: meta.encrypted ? undefined : data,
      encrypted: meta.encrypted,
      inline: meta.inline,
    };
  });
  if (at !== buffer.byteLength) throw Error("FEEDBACK_LOCAL_STORAGE");
  const { requestId, type, title, body, basic } = h;
  return { requestId, type, title, body, basic, files };
}

export class DraftStorage {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: Blob | undefined;
  private writes = Promise.resolve();

  constructor(private report: (error: unknown) => void) {}

  async read(): Promise<RestoredDraft | null> {
    await this.flush();
    const data = await window.TauriBridge.invoke<ArrayBuffer>("feedback_draft_load");
    return data ? unpackDraft(data) : null;
  }

  queue(draft: RestoredDraft | null) {
    try {
      this.waiting = draft ? packDraft(draft) : new Blob();
    } catch (error) {
      // Do not flush an older queued value over a more recent edit.
      this.waiting = undefined;
      this.report(error);
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 500);
  }

  flush() {
    clearTimeout(this.timer);
    const pending = this.waiting;
    this.waiting = undefined;
    if (pending) {
      this.writes = this.writes
        .then(async () => {
          await window.TauriBridge.invoke("feedback_draft_save", await pending.arrayBuffer());
        })
        .catch((error: unknown) => this.report(error));
    }
    return this.writes;
  }
}
