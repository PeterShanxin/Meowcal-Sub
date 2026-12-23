const digests = new WeakMap<Blob, Promise<string>>();

/** SHA-256 in hexadecimal. A file is read once. */
export function fileDigest(file: Blob) {
  let digest = digests.get(file);
  if (!digest) digests.set(file, (digest = file.arrayBuffer().then(sha256)));
  return digest;
}

export async function sha256(bytes: ArrayBuffer) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
