import type { Receipt } from "./feedback-delivery";
import { fileDigest } from "./feedback-digest";

/** Feedback and an error report are separate drafts. */
export type DraftSlot = "general" | "error";

interface SavedFile {
  name: string;
  type: string;
  digest: string;
}

export interface ReportIdentity {
  requestId: string;
  /** The draft content that this report was made from, without the diagnostics. */
  draft: string;
  /** The app version of the first try. The receiver compares it. */
  version: string;
  /** The encrypted items that the public issue counts. */
  encrypted: number;
  /** A public file is gone. Only a draft with the same content can send this report again. */
  incomplete?: boolean;
}

/** What a confirmed report sends, apart from its diagnostics. */
export interface ReportContent<F = File> {
  type: string;
  title: string;
  description: string;
  basic: boolean;
  publicFiles: F[];
  privateFiles: F[];
}

export interface StoredReport {
  identity: ReportIdentity;
  content: ReportContent;
  /** The report is posted, and the draft has changed since. */
  receipt?: Receipt;
}

interface DraftFields {
  type: string;
  title: string;
  body: string;
  basic: boolean;
  /** Whether the runtime record is left in. */
  runtime: boolean;
  /** Diagnostics other than the runtime record were selected. */
  diagnostics: boolean;
  nextId: number;
  screenshots: number;
}

interface FilePlace {
  id: number;
  inline: boolean;
  encrypted: boolean;
}

/** A draft as it is at one moment. Diagnostics are not part of it. */
export interface DraftSnapshot {
  fields: DraftFields;
  files: Array<FilePlace & { original: File }>;
  /** The reports to remember, the most important last. */
  reports: StoredReport[];
}

export interface RestoredDraft {
  fields: DraftFields;
  files: Array<FilePlace & { digest: string; name: string; original?: File }>;
  reports: StoredReport[];
}

interface SavedDraft {
  fields: DraftFields;
  files: Array<FilePlace & SavedFile>;
  reports: Array<ReportIdentity & ReportContent<SavedFile> & Pick<StoredReport, "receipt">>;
}

/** Reports with an unknown outcome that one draft keeps. Each can hold 20 MiB of public files. */
const keptReports = 3;

// One queue for all forms: a form that opens waits until the last one is saved.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(action: () => Promise<T>): Promise<T> {
  const result = queue.then(action);
  queue = result.catch(() => {});
  return result;
}

const invoke = <T>(command: string, args: Record<string, unknown> | ArrayBuffer) =>
  window.TauriBridge.invoke<T>(command, args);

/** The draft of one form. The app side protects it for the current Windows account. */
export class DraftStore {
  private stored = new Set<string>();

  constructor(private slot: DraftSlot) {}

  load(): Promise<RestoredDraft | null> {
    return inOrder(async () => {
      const buffer = await invoke<ArrayBuffer>("feedback_draft_load", { slot: this.slot });
      if (!buffer.byteLength) return null;
      const length = new DataView(buffer).getUint32(0);
      const { draft, files: stored } = JSON.parse(
        new TextDecoder().decode(buffer.slice(4, 4 + length)),
      ) as { draft: SavedDraft; files: Array<{ digest: string; size: number | null }> };
      const bytes = new Map<string, Blob>();
      let offset = 4 + length;
      for (const { digest, size } of stored) {
        if (size === null) continue;
        bytes.set(digest, new Blob([buffer.slice(offset, offset + size)]));
        this.stored.add(digest);
        offset += size;
      }
      const read = ({ name, type, digest }: SavedFile) => {
        const blob = bytes.get(digest);
        return blob && new File([blob], name, { type });
      };
      return {
        fields: draft.fields,
        files: draft.files.map(({ id, inline, encrypted, ...file }) => {
          const { digest, name } = file;
          return { id, inline, encrypted, digest, name, original: read(file) };
        }),
        reports: draft.reports.map((report) => restoreReport(report, read)),
      };
    });
  }

  save(snapshot: DraftSnapshot) {
    return inOrder(async () => {
      const files = new Map<string, File>();
      const draft = await describe(snapshot, files);
      const send = async (files: Map<string, File>) => {
        const added = [...files].filter(([digest]) => !this.stored.has(digest));
        const header = {
          slot: this.slot,
          draft,
          files: [...files.keys()],
          added: added.map(([digest, file]) => ({ digest, size: file.size })),
        };
        await invoke(
          "feedback_draft_save",
          await frame(
            header,
            added.map(([, file]) => file),
          ),
        );
      };
      try {
        await send(files).catch((error: unknown) => {
          // The saved copy expired while the form was open.
          if (String(error) !== "FEEDBACK_DRAFT_FILE_MISSING") throw error;
          this.stored.clear();
          return send(files);
        });
        this.stored = new Set(files.keys());
      } catch (error) {
        // Without room for a new file, still keep the text and what identifies each report.
        const kept = new Map([...files].filter(([digest]) => this.stored.has(digest)));
        if (kept.size < files.size)
          await send(kept).then(
            () => (this.stored = new Set(kept.keys())),
            () => {},
          );
        throw error;
      }
    });
  }

  discard() {
    return inOrder(async () => {
      await invoke("feedback_draft_discard", { slot: this.slot });
      this.stored.clear();
    });
  }
}

async function frame(header: unknown, files: File[]) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, json.length);
  return new Blob([length, json, ...files]).arrayBuffer();
}

/** The saved form of a draft. Collects the files that it names. */
async function describe(snapshot: DraftSnapshot, files: Map<string, File>): Promise<SavedDraft> {
  const store = async (file: File) => {
    const digest = await fileDigest(file);
    files.set(digest, file);
    return { name: file.name, type: file.type, digest };
  };
  const draft: SavedDraft = { fields: snapshot.fields, files: [], reports: [] };
  for (const { id, inline, encrypted, original } of snapshot.files)
    draft.files.push({ id, inline, encrypted, ...(await store(original)) });
  for (const { identity, content, receipt } of snapshot.reports.slice(-keptReports))
    draft.reports.push({
      ...identity,
      ...content,
      receipt,
      publicFiles: await Promise.all(content.publicFiles.map(store)),
      privateFiles: await Promise.all(content.privateFiles.map(store)),
    });
  return draft;
}

function restoreReport(
  saved: SavedDraft["reports"][number],
  read: (file: SavedFile) => File | undefined,
): StoredReport {
  const { requestId, draft, version, encrypted, receipt, ...content } = saved;
  const publicFiles = content.publicFiles.flatMap((file) => read(file) ?? []);
  // The receiver recognizes the report only by its complete public part.
  const incomplete = saved.incomplete || publicFiles.length < content.publicFiles.length;
  const privateFiles = content.privateFiles.flatMap((file) => read(file) ?? []);
  return {
    identity: { requestId, draft, version, encrypted, incomplete },
    content: { ...content, publicFiles, privateFiles },
    receipt,
  };
}
