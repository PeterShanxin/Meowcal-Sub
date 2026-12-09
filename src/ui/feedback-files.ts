import { t } from "../i18n";

const mib = 1024 * 1024;
export const feedbackErrors: Record<string, string> = {
  FEEDBACK_BODY_LENGTH: "Use at most 10,000 characters in the body.",
  FEEDBACK_NOT_CONFIGURED: "Feedback delivery is unavailable in this build.",
  FEEDBACK_RATE_LIMITED: "Too many reports were sent recently. Please try again later.",
  FEEDBACK_OFFLINE: "The service did not confirm delivery. Check your connection and send again.",
  FEEDBACK_BODY_TOO_LONG:
    "The GitHub issue would exceed 65,536 characters. Shorten the body or remove public files.",
  FEEDBACK_PAYLOAD_TOO_LARGE: "The feedback upload is too large. Remove a file and send again.",
  FEEDBACK_DRAFT_CHANGED: "This draft changed. Choose Post to send it again.",
  FEEDBACK_DRAFT_EXPIRED:
    "The uploaded files for this draft expired. Choose Post to send it again.",
  FEEDBACK_PREVIOUS_PENDING: "Check the previous submission before posting another one.",
  FEEDBACK_LOCAL_STORAGE: "Couldn’t save or restore this draft on this computer.",
  FEEDBACK_NO_PENDING: "There’s no previous submission to check.",
  FEEDBACK_PENDING: "The service did not confirm delivery. Check your connection and send again.",
  FEEDBACK_FILE_NAME: "Use a filename of up to 120 characters without path or control characters.",
  FEEDBACK_FILE_TYPE: "Could not prepare this image for public posting.",
  FEEDBACK_FILE_READ: "Could not read the attachment.",
  FEEDBACK_PUBLIC_COUNT: "Choose up to 8 public files, including inline screenshots.",
  FEEDBACK_PUBLIC_FILE_SIZE: "Each public file must be nonempty and at most 10 MiB.",
  FEEDBACK_PUBLIC_TOTAL: "Public files must total at most 20 MiB.",
  FEEDBACK_PRIVATE_COUNT: "Choose up to 64 encrypted items.",
  FEEDBACK_TOO_LARGE: "The encrypted archive exceeds 16 MiB. Remove an item.",
  FEEDBACK_REFERENCE: "A Markdown attachment reference is missing or private.",
};

export interface DraftFile {
  id: number;
  original: File;
  publicFile?: File;
  url?: string;
  encrypted: boolean;
  inline: boolean;
}

export function fileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < mib) return `${+(size / 1024).toFixed(1)} KiB`;
  return `${+(size / mib).toFixed(1)} MiB`;
}

export async function pickAttachment(): Promise<File | undefined> {
  const buffer = await window.TauriBridge.invoke<ArrayBuffer>("feedback_pick_attachment");
  if (!buffer.byteLength) return;
  const length = new DataView(buffer).getUint16(0);
  const name = new TextDecoder().decode(buffer.slice(2, 2 + length));
  return new File([buffer.slice(2 + length)], name);
}

export function validateName(name: string) {
  if (
    !name ||
    [...name].length > 120 ||
    name === "." ||
    name === ".." ||
    /[\\/:*?"<>|]|\p{Cc}/u.test(name)
  )
    throw Error("FEEDBACK_FILE_NAME");
}

export async function isFeedbackImage(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const magic = String.fromCharCode(...bytes);
  return (
    magic.startsWith("\x89PNG\r\n\x1a\n") ||
    magic.startsWith("\xff\xd8\xff") ||
    magic.startsWith("GIF87a") ||
    magic.startsWith("GIF89a") ||
    (magic.startsWith("RIFF") && magic.slice(8) === "WEBP") ||
    file.type.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif|tiff?|ico)$/i.test(file.name)
  );
}

export async function publicCopy(file: File, screenshot?: number): Promise<File> {
  if (file.size > 16 * mib) throw Error("FEEDBACK_PUBLIC_FILE_SIZE");
  if (screenshot === undefined && !(await isFeedbackImage(file)))
    return new File([file], file.name, { type: "application/octet-stream" });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw Error("FEEDBACK_FILE_TYPE");
  }
  try {
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw Error("FEEDBACK_FILE_TYPE");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw Error("FEEDBACK_FILE_TYPE");
    const stem = file.name.replace(/\.[^.]+$/, "");
    const name =
      screenshot === undefined
        ? `${[...stem].slice(0, 116).join("")}.png`
        : `screenshot-${screenshot}.png`;
    return new File([blob], name, { type: "image/png" });
  } finally {
    bitmap.close();
  }
}

export function limits(files: DraftFile[], referenced: Set<number>, diagnostics: number) {
  const publicFiles = files.filter((f) => !f.encrypted && (!f.inline || referenced.has(f.id)));
  const privateFiles = files.filter((f) => f.encrypted);
  if (publicFiles.length > 8) throw Error("FEEDBACK_PUBLIC_COUNT");
  const sizes = publicFiles.map((f) => f.publicFile!.size);
  if (sizes.some((size) => size < 1 || size > 10 * mib)) throw Error("FEEDBACK_PUBLIC_FILE_SIZE");
  if (sizes.reduce((n, size) => n + size, 0) > 20 * mib) throw Error("FEEDBACK_PUBLIC_TOTAL");
  if (privateFiles.length + diagnostics > 64) throw Error("FEEDBACK_PRIVATE_COUNT");
  if (privateFiles.reduce((n, f) => n + f.original.size, 0) > 16 * mib)
    throw Error("FEEDBACK_TOO_LARGE");
  return { publicFiles, privateFiles };
}

export async function sendDraft(
  request: Record<string, unknown>,
  description: string,
  publicFiles: DraftFile[],
  privateFiles: DraftFile[],
) {
  const publicBytes = publicFiles.map((f) => f.publicFile!);
  const privateBytes = privateFiles.map((f) => f.original);
  const meta = (f: File) => ({
    name: f.name,
    type: f.type || "application/octet-stream",
    size: f.size,
  });
  const header = new TextEncoder().encode(
    JSON.stringify({
      ...request,
      description,
      files: publicBytes.map(meta),
      privateFiles: privateBytes.map(meta),
    }),
  );
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, header.length);
  const buffer = await new Blob([length, header, ...publicBytes, ...privateBytes]).arrayBuffer();
  return window.TauriBridge.invoke<{ issueNumber: number; savedToHistory: boolean }>(
    "feedback_send",
    buffer,
  );
}

export function screenshotAlt(n: number) {
  return t("Screenshot {number}", { number: n });
}
