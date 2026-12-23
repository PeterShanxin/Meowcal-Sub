import type { Receipt } from "./feedback-delivery";
import type { ReportContent, ReportIdentity, StoredReport } from "./feedback-draft-store";
import { packReport } from "./feedback-files";
import { parseBody } from "./feedback-markdown";
import type { Attempt } from "./feedback-posting";

/** A receipt can arrive after its form closed. The saved draft then still asks about it. */
const receipts = new Map<string, Receipt>();

/** One confirmed report. Every try sends the same public bytes under the same request ID. */
export class Report implements Attempt {
  sending = false;
  unconfirmed = false;
  private packed?: Promise<ArrayBuffer>;

  constructor(
    public identity: ReportIdentity,
    public content: ReportContent,
    /** Absent after a restart, because diagnostics are never saved. */
    private diagnostics?: { snapshotId: string; materialIds: string[] },
  ) {}

  get receipt() {
    return receipts.get(this.identity.requestId);
  }
  set receipt(receipt: Receipt | undefined) {
    if (receipt) receipts.set(this.identity.requestId, receipt);
  }

  /** Fill in the files that are gone from the draft that this report was made from. */
  complete({ publicFiles, privateFiles }: ReportContent) {
    if (this.identity.incomplete) {
      this.identity = { ...this.identity, incomplete: false };
      this.content = { ...this.content, publicFiles };
    }
    if (privateFiles.length > this.content.privateFiles.length)
      this.content = { ...this.content, privateFiles };
  }

  /** What the draft remembers about this report. A posted one is not sent again. */
  get record(): StoredReport {
    const { identity, content, receipt } = this;
    if (!receipt) return { identity, content };
    const empty = { ...content, publicFiles: [], privateFiles: [] };
    return { identity: { ...identity, incomplete: true }, content: empty, receipt };
  }

  /** The receiver may have posted it, or may be about to, and no receipt came back yet. */
  get unsettled() {
    return (this.sending || this.unconfirmed) && !this.receipt;
  }

  get publicCounts() {
    const { embedded } = parseBody(this.content.description);
    const { publicFiles } = this.content;
    const images = publicFiles.filter((f, i) => f.type.startsWith("image/") && embedded.has(i));
    return { images: images.length, files: publicFiles.length - images.length };
  }

  async send() {
    this.packed ??= this.pack();
    return window.TauriBridge.invoke<Receipt>("feedback_send", await this.packed);
  }

  private pack() {
    const { requestId, version, encrypted } = this.identity;
    const { type, title, basic, description, publicFiles, privateFiles } = this.content;
    const request = {
      requestId,
      type,
      publicReport: { title, basic },
      ...(this.diagnostics ?? {
        snapshotId: "",
        materialIds: [],
        resend: { version, encrypted },
      }),
    };
    return packReport(request, description, publicFiles, privateFiles);
  }
}
