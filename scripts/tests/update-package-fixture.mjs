// A signed update package for the native smoke. The key exists only for this test:
// the smoke build trusts it, and no released app does. Prints the public key for the
// step that builds the app.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const digest = (name, data) => createHash(name).update(data).digest();
const base64 = (...parts) =>
  Buffer.concat(parts.map((part) => Buffer.from(part))).toString("base64");

const seed = digest("sha256", "Meowcal Sub update smoke, not a release key");
const keyId = seed.subarray(0, 8);
// The fixed DER header of a raw Ed25519 seed.
const header = Buffer.from("302e020100300506032b657004220420", "hex");
const key = createPrivateKey({
  key: Buffer.concat([header, seed]),
  format: "der",
  type: "pkcs8",
});

/** The minisign public key file, encoded as `plugins.updater.pubkey` expects it. */
export function updatePublicKey() {
  const raw = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
  return base64(`untrusted comment: update smoke\n${base64("Ed", keyId, raw)}\n`);
}

/** The minisign signature of `bytes`, encoded as an update feed carries it. */
export function signPackage(bytes) {
  const signature = sign(null, digest("blake2b512", bytes), key);
  const comment = "update smoke";
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key);
  return base64(
    `untrusted comment: update smoke\n${base64("ED", keyId, signature)}\n` +
      `trusted comment: ${comment}\n${base64(global)}\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.stdout.write(updatePublicKey());
