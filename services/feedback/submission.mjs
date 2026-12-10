import { MAX_METADATA, MAX_PUBLIC_FILE_BYTES, parseV3 } from "./v3.mjs";

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_PUBLIC_BYTES = 25_000;
const AGE_HEADER = new TextEncoder().encode("age-encryption.org/v1\n");

export const isV3 = (request) => new URL(request.url).pathname === "/v3/reports";
export const isPublic = (request) => new URL(request.url).pathname !== "/v1/reports";
export const minBytes = (request) => (isPublic(request) ? 6 : 100);
export const maxBytes = (request) =>
  isV3(request)
    ? 4 + MAX_METADATA + MAX_PUBLIC_FILE_BYTES + MAX_BYTES
    : MAX_BYTES + (isPublic(request) ? 4 + MAX_PUBLIC_BYTES : 0);

async function readReportBytes(request) {
  const size = Number(request.headers.get("Content-Length"));
  if (
    !Number.isSafeInteger(size) ||
    size < minBytes(request) ||
    size > maxBytes(request) ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (written + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, written);
      written += value.length;
    }
    return written === size ? bytes : null;
  } finally {
    reader.releaseLock();
  }
}

function isCiphertext(bytes) {
  return (
    bytes.length >= 100 && bytes.length <= MAX_BYTES && AGE_HEADER.every((b, i) => bytes[i] === b)
  );
}

export async function readSubmission(request) {
  const bytes = await readReportBytes(request);
  if (!bytes) return null;
  if (!isPublic(request)) return isCiphertext(bytes) ? { ciphertext: bytes, digest: null } : null;

  const length = new DataView(bytes.buffer).getUint32(0);
  if (
    !length ||
    length > (isV3(request) ? MAX_METADATA : MAX_PUBLIC_BYTES) ||
    bytes.length < length + 4
  )
    return null;
  const prefix = bytes.subarray(4, length + 4);
  const ciphertext = bytes.subarray(length + 4);
  let issue;
  try {
    issue = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(prefix));
  } catch {
    return null;
  }
  if (isV3(request)) return parseV3(issue, prefix, ciphertext, isCiphertext);
  if (ciphertext.length && !isCiphertext(ciphertext)) return null;
  if (
    !issue ||
    typeof issue !== "object" ||
    Object.keys(issue).length !== 3 ||
    typeof issue.title !== "string" ||
    !issue.title.trim() ||
    [...issue.title].length > 120 ||
    // eslint-disable-next-line no-control-regex -- Report titles must reject control characters.
    /[\x00-\x1f\x7f-\x9f]/.test(issue.title) ||
    typeof issue.description !== "string" ||
    !issue.description.trim() ||
    [...issue.description].length > 4000 ||
    typeof issue.basic !== "boolean"
  )
    return null;
  issue = {
    title: issue.title.trim(),
    description: issue.description.trim(),
    basic: issue.basic,
    attached: !!ciphertext.length,
  };
  // Do not retain public prose in the service. Bind retry to the approved preview,
  // without hashing the randomized archive encryption or storing the prose itself.
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(issue)),
  );
  const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  return { ciphertext, issue, digest };
}
