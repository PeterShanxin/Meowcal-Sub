import { expect, type Page } from "@playwright/test";
import type {
  FeedbackPreview,
  FeedbackType,
  RuntimeDiagnostics,
} from "../../src/ui/feedback-model";

export const preview: FeedbackPreview = {
  snapshotId: "fixture-snapshot",
  receiverOrigin: "https://reports.example.test",
  version: "0.14.0",
  windows: "Windows 11 (build 26300)",
  stages: [{ stage: "translation", status: "failed", elapsedMs: 1200, code: "TRANSLATION_FAILED" }],
  materials: [
    {
      id: "words",
      kind: "translation",
      label: "Source and translation",
      text: "Moonrise at the observatory.\n天文台上空的月亮。",
    },
    { id: "folder", kind: "path", label: "Session log path", text: "C:\\fixture\\session.log" },
  ],
};

export const runtimeRecord: RuntimeDiagnostics = {
  schemaVersion: 1,
  appVersion: "0.16.0",
  coreVersion: "0.3.2",
  channel: "direct",
  architecture: "arm64",
  windowsBuild: 26300,
  recognitionProfile: "automatic",
  profileChoiceOrigin: "default",
  routingOrigin: "automatic",
  requestedReader: { kind: "pack", id: "korean" },
  actualReader: { kind: "windows", id: "ko" },
  languageRegistryVersion: 3,
  sourceTag: "ko",
  targetTag: "en",
  translationBackend: "npu",
  backendReason: "accelerated",
  modelId: "fictional-model-1.8b",
  fallbackReasons: ["packMissing"],
  errorCounts: { TRANSLATION_TIMEOUT: 2 },
  latency: { recognitionMs: 42, translationMs: 310, endToEndMs: 780 },
  durationSeconds: 95,
};
export const previewWithRuntime: FeedbackPreview = {
  ...preview,
  materials: [
    { id: "runtime", kind: "runtime", label: "Runtime diagnostics", runtime: runtimeRecord },
  ],
};

export interface HistoryFixture {
  issueNumber: number;
  title: string;
  type: FeedbackType;
  postedAt: number;
}

export const historyFixtures: HistoryFixture[] = [
  {
    issueNumber: 487,
    title:
      "Moonrise subtitles disappear when two speakers trade lines during the observatory scene",
    type: "subtitles",
    postedAt: Date.UTC(2026, 11, 6, 12),
  },
  {
    issueNumber: 461,
    title: "Keep the last subtitle a little longer",
    type: "suggestion",
    postedAt: Date.UTC(2026, 11, 3, 12),
  },
  {
    issueNumber: 432,
    title: "Text recognition misses the station sign",
    type: "ocr",
    postedAt: Date.UTC(2026, 10, 27, 12),
  },
];

declare global {
  interface Window {
    feedbackRequests: Array<{ header: Record<string, unknown>; data: number[] }>;
    feedbackPreviews: unknown[];
    feedbackOpened: string[];
    feedbackCopied: string[];
    feedbackRemoved: number[];
    feedbackAnswer?: () => void;
    feedbackPreviewReady?: () => void;
    feedbackDraftStore: (command: string, args?: Record<string, unknown> | ArrayBuffer) => unknown;
    /** The code that saving, loading and discarding fail with. */
    feedbackDraftFailure?: string;
  }
}

/** The app side of the draft store. Session storage outlives a reload, as files outlive a restart. */
async function installDraftStore(page: Page) {
  await page.addInitScript(() => {
    type Stored = { draft: unknown; files: Record<string, number[] | null> };
    const key = (slot: unknown) => `feedback-draft-${String(slot)}`;
    const read = (slot: unknown) =>
      JSON.parse(sessionStorage.getItem(key(slot)) ?? "null") as Stored | null;
    window.feedbackDraftStore = (command, args) => {
      if (window.feedbackDraftFailure) throw window.feedbackDraftFailure;
      if (args instanceof ArrayBuffer) {
        // Session storage has no room for the largest attachments.
        if (args.byteLength > 1 << 20) throw "FEEDBACK_DRAFT_UNAVAILABLE";
        const length = new DataView(args).getUint32(0);
        const header = JSON.parse(new TextDecoder().decode(args.slice(4, 4 + length)));
        const files: Stored["files"] = {};
        let offset = 4 + length;
        for (const { digest, size } of header.added) {
          files[digest] = [...new Uint8Array(args, offset, size)];
          offset += size;
        }
        for (const digest of header.files) {
          const bytes = files[digest] ?? read(header.slot)?.files[digest];
          if (!bytes) throw "FEEDBACK_DRAFT_FILE_MISSING";
          files[digest] = bytes;
        }
        sessionStorage.setItem(key(header.slot), JSON.stringify({ draft: header.draft, files }));
        return;
      }
      if (command === "feedback_draft_discard") {
        sessionStorage.removeItem(key(args!.slot));
        return;
      }
      const stored = read(args!.slot);
      if (!stored) return new ArrayBuffer(0);
      const files = Object.entries(stored.files);
      const header = new TextEncoder().encode(
        JSON.stringify({
          draft: stored.draft,
          files: files.map(([digest, bytes]) => ({ digest, size: bytes?.length ?? null })),
        }),
      );
      const bytes = files.flatMap(([, file]) => file ?? []);
      const buffer = new Uint8Array(4 + header.length + bytes.length);
      new DataView(buffer.buffer).setUint32(0, header.length);
      buffer.set(header, 4);
      buffer.set(bytes, 4 + header.length);
      return buffer.buffer;
    };
  });
}

export async function start(
  page: Page,
  /** Codes for the first sends. `HOLD` succeeds after `feedbackAnswer()`. Later sends succeed. */
  failures: string[] = [],
  history: { records?: HistoryFixture[]; unavailable?: boolean; openerUnavailable?: boolean } = {},
  setup: { preview?: FeedbackPreview; uiLanguage?: string; holdPreview?: boolean } = {},
) {
  await installDraftStore(page);
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      json:
        path === "/api/engine/status"
          ? { phase: "ready" }
          : path === "/api/settings"
            ? { uiLanguage: setup.uiLanguage ?? "en" }
            : path === "/api/ocr/languages"
              ? ["en-US"]
              : null,
    });
  });
  await page.goto("/");
  await expect(page.locator("#home-title")).toBeVisible();
  await page.evaluate(
    ({ preview, failures, history, holdPreview }) => {
      const original = window.TauriBridge.invoke;
      let records = history.records ?? [];
      window.feedbackRequests = [];
      window.feedbackPreviews = [];
      window.feedbackOpened = [];
      window.feedbackCopied = [];
      window.feedbackRemoved = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            window.feedbackCopied.push(text);
          },
        },
      });
      window.TauriBridge.invoke = async <T>(
        command: string,
        args?: Record<string, unknown> | ArrayBuffer,
      ): Promise<T> => {
        if (command.startsWith("feedback_draft_"))
          return window.feedbackDraftStore(command, args) as T;
        if (command === "feedback_preview") {
          window.feedbackPreviews.push(args);
          if (holdPreview)
            await new Promise<void>((resolve) => (window.feedbackPreviewReady = resolve));
          return preview as T;
        }
        if (command === "feedback_pick_attachment") {
          const name = new TextEncoder().encode("observation.txt");
          const bytes = new Uint8Array(2 + name.length + 5);
          new DataView(bytes.buffer).setUint16(0, name.length);
          bytes.set(name, 2);
          bytes.set(new TextEncoder().encode("night"), 2 + name.length);
          return bytes.buffer as T;
        }
        if (command === "plugin:opener|open_url") {
          window.feedbackOpened.push((args as { url: string }).url);
          if (history.openerUnavailable) throw Error("Offline GitHub fixture");
          return undefined as T;
        }
        if (command === "feedback_history_list") {
          if (history.unavailable) throw Error("FEEDBACK_HISTORY_UNAVAILABLE");
          return records as T;
        }
        if (command === "feedback_history_remove") {
          const { issueNumber } = args as { issueNumber: number };
          window.feedbackRemoved.push(issueNumber);
          records = records.filter((row) => row.issueNumber !== issueNumber);
          return records as T;
        }
        if (command === "feedback_send") {
          const buffer = args as ArrayBuffer,
            len = new DataView(buffer).getUint32(0);
          const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + len)));
          window.feedbackRequests.push({ header, data: [...new Uint8Array(buffer, 4 + len)] });
          const failure = failures[window.feedbackRequests.length - 1];
          if (failure === "HOLD")
            await new Promise<void>((resolve) => (window.feedbackAnswer = resolve));
          else if (failure) throw { code: failure };
          const issueNumber = 482;
          if (!history.unavailable) {
            records = [
              {
                issueNumber,
                title: header.publicReport.title,
                type: header.type,
                postedAt: Date.now(),
              },
              ...records,
            ];
          }
          return { issueNumber, savedToHistory: !history.unavailable } as T;
        }
        return original(command, args);
      };
    },
    { preview: setup.preview ?? preview, failures, history, holdPreview: setup.holdPreview },
  );
}
export const unconfirmedMessage =
  "Could not confirm whether your feedback was posted. Trying again will not post it twice.";
export const dialog = (p: Page) => p.getByRole("dialog", { name: "Feedback", exact: true });
export const confirm = (p: Page) => p.getByRole("dialog", { name: "Post this feedback?" });
export async function compose(page: Page) {
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const d = dialog(page);
  await d.getByLabel("Feedback type").selectOption("translation");
  await d.getByLabel("Issue title").fill("Moonrise at the observatory");
  await d
    .getByRole("textbox", { name: "Body", exact: true })
    .fill("The last line of the moonrise scene appears twice.\n\n");
}
export async function image(page: Page, event: "drop" | "paste" = "paste") {
  await dialog(page)
    .locator("textarea")
    .evaluate(async (input, event) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 160;
      const ctx = canvas.getContext("2d")!;
      const sky = ctx.createLinearGradient(0, 0, 480, 160);
      sky.addColorStop(0, "#152342");
      sky.addColorStop(1, "#74658c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 480, 160);
      ctx.fillStyle = "#fbefd1";
      ctx.beginPath();
      ctx.arc(358, 54, 26, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = "#152334";
      ctx.beginPath();
      ctx.moveTo(0, 116);
      ctx.lineTo(109, 65);
      ctx.lineTo(250, 148);
      ctx.lineTo(410, 85);
      ctx.lineTo(480, 122);
      ctx.lineTo(480, 160);
      ctx.lineTo(0, 160);
      ctx.fill();
      ctx.fillStyle = "white";
      ctx.font = "16px sans-serif";
      ctx.fillText("The moon is rising.", 18, 142);
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "scene.png", { type: "image/png" }));
      input.dispatchEvent(
        event === "paste"
          ? new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            })
          : new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }, event);
}
export async function drop(page: Page, name: string, size: number) {
  await dialog(page)
    .locator("textarea")
    .evaluate(
      (input, { name, size }) => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([new Uint8Array(size)], name, { type: "application/octet-stream" }),
        );
        input.dispatchEvent(
          new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      },
      { name, size },
    );
}
export const sentCount = (page: Page) => page.evaluate(() => window.feedbackRequests.length);
/** Take over time, so that retries run only when a test advances the clock. */
export async function holdClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}
/** Let every automatic retry of the current post run and fail. */
export async function exhaustRetries(page: Page) {
  const alert = confirm(page).getByRole("alert");
  await expect(confirm(page).getByRole("status")).not.toBeEmpty();
  await expect(async () => {
    await page.clock.runFor(16_000);
    await expect(alert).toBeVisible({ timeout: 200 });
  }).toPass();
}
export const lostReplies = (tries: number) => Array<string>(tries).fill("FEEDBACK_PENDING");
export const offline = (tries: number) => Array<string>(tries).fill("FEEDBACK_OFFLINE");
export const row = (page: Page, name: string) =>
  dialog(page).locator(".feedback-file").filter({ hasText: name });
export const postButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "Post to GitHub" });
export const historyButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "My feedback" });
export const historyPanel = (page: Page) =>
  dialog(page).getByRole("region", { name: "My feedback" });
/** What is saved for a form, or null. */
export const savedDraft = (page: Page, slot = "general") =>
  page.evaluate((key) => sessionStorage.getItem(key), `feedback-draft-${slot}`);
export const openFeedback = (page: Page) =>
  page.getByRole("button", { name: "Feedback", exact: true }).click();
