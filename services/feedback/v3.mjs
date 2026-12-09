const MiB = 1024 * 1024;
export const MAX_METADATA = 65536;
export const MAX_PUBLIC_FILE_BYTES = 20 * MiB;
const signatures = new Map([
  ["image/png", [137, 80, 78, 71, 13, 10, 26, 10]],
  ["image/jpeg", [255, 216, 255]],
]);
const control = /[\x00-\x1f\x7f-\x9f]/;

function hasKeys(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validText(text, max) {
  return (
    typeof text === "string" &&
    text.isWellFormed() &&
    !!text.trim() &&
    [...text.trim()].length <= max
  );
}

function validFile(file) {
  return (
    hasKeys(file, ["name", "type", "size"]) &&
    typeof file.name === "string" &&
    file.name.isWellFormed() &&
    file.name.length > 0 &&
    [...file.name].length <= 120 &&
    !control.test(file.name) &&
    !/[/\\:*?"<>|]/.test(file.name) &&
    file.name !== "." &&
    file.name !== ".." &&
    ["image/png", "image/jpeg", "image/webp", "image/gif", "application/octet-stream"].includes(
      file.type,
    ) &&
    Number.isInteger(file.size) &&
    file.size >= 1 &&
    file.size <= 10 * MiB
  );
}

function matchesType(type, bytes) {
  if (type === "application/octet-stream") return true;
  const signature = signatures.get(type);
  if (signature) return signature.every((byte, i) => bytes[i] === byte);
  const fourCC = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
  if (type === "image/webp") return fourCC(0, 4) === "RIFF" && fourCC(8, 12) === "WEBP";
  return ["GIF87a", "GIF89a"].includes(fourCC(0, 6));
}

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function parseV3(issue, prefix, payload, isCiphertext) {
  if (
    !hasKeys(issue, ["title", "description", "basic", "encrypted", "files"]) ||
    !validText(issue.title, 120) ||
    control.test(issue.title) ||
    !validText(issue.description, 10000) ||
    typeof issue.basic !== "boolean" ||
    !Number.isInteger(issue.encrypted) ||
    issue.encrypted < 0 ||
    issue.encrypted > 64 ||
    !Array.isArray(issue.files) ||
    issue.files.length > 8 ||
    !issue.files.every(validFile)
  )
    return null;
  const size = issue.files.reduce((sum, file) => sum + file.size, 0);
  if (size > MAX_PUBLIC_FILE_BYTES || size > payload.length) return null;
  const ciphertext = payload.subarray(size);
  const hasArchive = ciphertext.length > 0;
  if (hasArchive !== Boolean(issue.encrypted) || (hasArchive && !isCiphertext(ciphertext)))
    return null;

  const hashes = new Uint8Array(32 * (1 + issue.files.length));
  hashes.set(await sha256(prefix));
  let offset = 0;
  const files = [];
  for (const file of issue.files) {
    const bytes = payload.subarray(offset, offset + file.size);
    if (!matchesType(file.type, bytes)) return null;
    hashes.set(await sha256(bytes), 32 * (1 + files.length));
    files.push({ ...file, bytes });
    offset += file.size;
  }
  return { issue, files, ciphertext, digest: "v3:" + hex(await sha256(hashes)) };
}

export const newFileId = () => hex(crypto.getRandomValues(new Uint8Array(16)));

export function encodedName(name) {
  // Parentheses and apostrophes are legal in a filename and delimit Markdown or header values.
  return encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export async function storePublicFiles(bucket, files, ids) {
  for (const [i, file] of files.entries()) {
    await bucket.put(ids[i], file.bytes, {
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: file.type },
      customMetadata: { name: encodedName(file.name) },
    });
  }
}

export async function readPublicFile(bucket, pathname, isPublished) {
  const match = /^\/v1\/files\/([a-f0-9]{32})\/([^/]+)$/.exec(pathname);
  const object = match && isPublished(match[1]) && (await bucket.get(match[1]));
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "no-store",
  };
  // Recheck after R2 I/O: a retention decision may have been persisted meanwhile.
  if (!object || match[2] !== object.customMetadata?.name || !isPublished(match[1]))
    return new Response(null, { status: 404, headers });
  headers["Content-Type"] = object.httpMetadata.contentType;
  if (headers["Content-Type"] === "application/octet-stream")
    headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + match[2];
  return new Response(object.body, { headers });
}
