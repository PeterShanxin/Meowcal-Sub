import { feedbackTypes, type FeedbackType } from "./feedback-model";
import type { DraftFile } from "./feedback-files";

interface StoredFile {
  name: string;
  mime: string;
  size: number;
}

interface DraftHeader {
  version: 1;
  requestId: string;
  type: FeedbackType | "";
  title: string;
  body: string;
  basic: boolean;
  files: Array<
    StoredFile & {
      id: number;
      publicCopy?: StoredFile;
      inline: boolean;
      encrypted: boolean;
    }
  >;
}

export type RestoredDraft = Omit<DraftHeader, "version" | "files"> & { files: DraftFile[] };
const maxHeader = 128 * 1024;
// 16 MiB private + 8 originals of up to 16 MiB + 20 MiB public.
const maxData = 164 * 1024 * 1024;
const maxFiles = 64 + 8;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function packDraft(draft: RestoredDraft): Blob {
  if (!draft.title && !draft.body && !draft.files.length) return new Blob();
  const parts: File[] = [];
  const meta = ({ name, type: mime, size }: File): StoredFile => ({ name, mime, size });
  const files = draft.files.map((file) => {
    const copy = file.publicFile;
    if (!file.encrypted && !copy) throw Error("FEEDBACK_LOCAL_STORAGE");
    parts.push(file.original);
    const different = !file.encrypted && copy && copy !== file.original ? copy : undefined;
    if (different) parts.push(different);
    return {
      ...meta(file.original),
      ...(different ? { publicCopy: meta(different) } : {}),
      id: file.id,
      inline: file.inline,
      encrypted: file.encrypted,
    };
  });
  const header: DraftHeader = {
    version: 1,
    requestId: draft.requestId,
    type: draft.type,
    title: draft.title,
    body: draft.body,
    basic: draft.basic,
    files,
  };
  const metadata = new TextEncoder().encode(JSON.stringify(header));
  if (metadata.byteLength > maxHeader || parts.reduce((n, file) => n + file.size, 0) > maxData)
    throw Error("FEEDBACK_LOCAL_STORAGE");
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, metadata.byteLength);
  return new Blob([prefix, metadata, ...parts]);
}

export function unpackDraft(buffer: ArrayBuffer): RestoredDraft | null {
  if (!buffer.byteLength) return null;
  if (buffer.byteLength < 4) throw Error("FEEDBACK_LOCAL_STORAGE");
  const size = new DataView(buffer).getUint32(0);
  if (size > maxHeader || 4 + size > buffer.byteLength || buffer.byteLength - 4 - size > maxData)
    throw Error("FEEDBACK_LOCAL_STORAGE");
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
  const read = (meta: StoredFile, maxSize: number) => {
    if (
      typeof meta.name !== "string" ||
      typeof meta.mime !== "string" ||
      !Number.isSafeInteger(meta.size) ||
      meta.size < 0 ||
      meta.size > maxSize ||
      at + meta.size > buffer.byteLength
    )
      throw Error("FEEDBACK_LOCAL_STORAGE");
    const data = new File([buffer.slice(at, at + meta.size)], meta.name, { type: meta.mime });
    at += meta.size;
    return data;
  };
  const files = h.files.map((meta): DraftFile => {
    if (
      !Number.isSafeInteger(meta.id) ||
      meta.id < 0 ||
      meta.id > 100_000 ||
      seen.has(meta.id) ||
      typeof meta.encrypted !== "boolean" ||
      typeof meta.inline !== "boolean" ||
      (meta.encrypted && (meta.inline || meta.publicCopy !== undefined))
    )
      throw Error("FEEDBACK_LOCAL_STORAGE");
    seen.add(meta.id);
    const original = read(meta, 16 * 1024 * 1024);
    const publicFile = meta.encrypted
      ? undefined
      : meta.publicCopy === undefined
        ? original
        : read(meta.publicCopy, 10 * 1024 * 1024);
    return { id: meta.id, original, publicFile, encrypted: meta.encrypted, inline: meta.inline };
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
