import { afterEach, describe, expect, it, vi } from "vitest";
import { currentFault, feedbackIssueUrl, requestPreview } from "../../src/ui/feedback-model";
import type { UiSnapshot } from "../../src/ui/contracts";
import {
  fileSize,
  isFeedbackImage,
  limits,
  pickAttachment,
  publicCopy,
  screenshotAlt,
  sendDraft,
  validateName,
  type DraftFile,
} from "../../src/ui/feedback-files";

afterEach(() => {
  vi.unstubAllGlobals();
});

function bridge(invoke: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("window", { TauriBridge: { invoke } });
}

describe("feedback attachment and delivery contract", () => {
  it("preserves the filename and bytes returned by the native picker", async () => {
    const name = new TextEncoder().encode("sample.txt");
    const bytes = new Uint8Array(2 + name.length + 1);
    new DataView(bytes.buffer).setUint16(0, name.length);
    bytes.set(name, 2);
    bytes[bytes.length - 1] = 97;
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(new ArrayBuffer(0))
      .mockResolvedValueOnce(bytes.buffer);
    bridge(invoke);
    expect(await pickAttachment()).toBeUndefined();
    const file = await pickAttachment();
    expect(file?.name).toBe("sample.txt");
    expect(await file?.text()).toBe("a");
  });

  it("only puts referenced public files into the wire envelope and keeps private files separate", async () => {
    const make = (id: number, encrypted: boolean, inline: boolean, name: string): DraftFile => {
      const file = new File([name], name);
      return { id, encrypted, inline, original: file, publicFile: encrypted ? undefined : file };
    };
    const files = [
      make(0, false, true, "shown"),
      make(1, false, true, "left-out"),
      make(2, true, false, "private"),
    ];
    const { publicFiles, privateFiles } = limits(files, new Set([0]), 0);
    expect(publicFiles.map(({ id }) => id)).toEqual([0]);
    expect(privateFiles.map(({ id }) => id)).toEqual([2]);
    const invoke = vi.fn().mockResolvedValue({ issueNumber: 482, savedToHistory: true });
    bridge(invoke);
    await expect(
      sendDraft({ requestId: "fictional-test" }, "example", publicFiles, privateFiles),
    ).resolves.toEqual({ issueNumber: 482, savedToHistory: true });
    const [command, buffer] = invoke.mock.calls[0] as [string, ArrayBuffer];
    expect(command).toBe("feedback_send");
    const head = new DataView(buffer).getUint32(0);
    const decoder = new TextDecoder();
    expect(JSON.parse(decoder.decode(buffer.slice(4, 4 + head)))).toMatchObject({
      files: [{ name: "shown" }],
      privateFiles: [{ name: "private" }],
    });
    expect(decoder.decode(buffer.slice(4 + head))).toBe("shownprivate");
  });

  it("labels sizes, recognizes images and rejects unsafe names", async () => {
    expect([fileSize(50), fileSize(1536), fileSize(2 * 1024 * 1024)]).toEqual([
      "50 B",
      "1.5 KiB",
      "2 MiB",
    ]);
    expect(() => validateName("not/allowed")).toThrow("FEEDBACK_FILE_NAME");
    expect(() => validateName("readme.txt")).not.toThrow();
    expect(screenshotAlt(2)).toBe("Screenshot 2");
    expect(await isFeedbackImage(new File(["GIF89a"], "unknown"))).toBe(true);
    expect(await isFeedbackImage(new File(["not a picture"], "file.txt"))).toBe(false);
    const file = await publicCopy(new File(["notes"], "report.txt", { type: "text/plain" }));
    expect(file.type).toBe("application/octet-stream");
    expect(await file.text()).toBe("notes");
  });

  it("normalizes a screenshot to PNG, closes the decoded image, and fails closed on a bad decode", async () => {
    const bitmap = { width: 2880, height: 1440, close: vi.fn() };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (cb: (blob: Blob) => void) => cb(new Blob(["test PNG bytes"])),
    };
    const decoder = vi
      .fn()
      .mockResolvedValueOnce(bitmap)
      .mockRejectedValueOnce(new Error("bad image"));
    vi.stubGlobal("createImageBitmap", decoder);
    vi.stubGlobal("document", { createElement: () => canvas });
    const picture = new File(["image source"], "sample.gif", { type: "image/gif" });
    const normalized = await publicCopy(picture, 1);
    expect(normalized.name).toBe("screenshot-1.png");
    expect(normalized.type).toBe("image/png");
    expect([canvas.width, canvas.height]).toEqual([1440, 720]);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    await expect(publicCopy(picture, 1)).rejects.toThrow("FEEDBACK_FILE_TYPE");
  });

  it("requests diagnostics only for the current fault and returns the receipt URL", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error("no local preview"));
    bridge(invoke);
    expect(await requestPreview("CAPTURE_FAILED", "fixture")).toBeNull();
    expect(invoke).toHaveBeenCalledWith("feedback_preview", {
      faultCode: "CAPTURE_FAILED",
      faultToken: "fixture",
    });
    expect(
      currentFault({
        error: "Capture failed",
        captureFault: { message: "Capture failed", code: "CAPTURE_FAILED", token: "fixture" },
      } as UiSnapshot),
    ).toEqual({ code: "CAPTURE_FAILED", identity: "Capture failed", token: "fixture" });
    expect(feedbackIssueUrl(482)).toMatch(/\/issues\/482$/);
  });
});
