import { modelFiles } from "./local-models.js";

const CACHE = "local-translation-models";

/** `code` is part of the engine contract; `message` is for logs only. */
export class LocalEngineError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "LocalEngineError";
    this.code = code;
  }
}

/** Returns the decompressed buffers of one model, in `modelFiles` order. */
export async function loadModel(id, onBytes) {
  const cache = await caches.open(CACHE);
  const buffers = [];
  for (const file of modelFiles(id)) {
    const cached = await cache.match(file.url);
    const packed = cached ? await cached.arrayBuffer() : await download(file, cache, onBytes);
    if (cached) onBytes(file.bytes);
    buffers.push(await gunzip(packed));
  }
  return buffers;
}

async function download(file, cache, onBytes) {
  const packed = await fetchBytes(file, onBytes);
  if ((await sha256(packed)) !== file.sha256) {
    throw new LocalEngineError("model-integrity-failed", `Checksum mismatch: ${file.name}`);
  }
  try {
    await cache.put(file.url, new Response(packed));
  } catch (cause) {
    throw new LocalEngineError("model-storage-failed", `Cannot store ${file.name}`, { cause });
  }
  return packed;
}

async function fetchBytes(file, onBytes) {
  const chunks = [];
  let received = 0;
  try {
    const response = await fetch(file.url, { cache: "no-store", credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for await (const chunk of response.body) {
      chunks.push(chunk);
      received += chunk.length;
      if (received > file.bytes) break;
      onBytes(chunk.length);
    }
  } catch (cause) {
    throw new LocalEngineError("model-download-failed", `Cannot download ${file.name}`, { cause });
  }
  return new Blob(chunks).arrayBuffer();
}

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function gunzip(packed) {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}
