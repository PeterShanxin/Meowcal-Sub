import { cp, mkdir, rm } from "node:fs/promises";

const source = new URL("../node_modules/@browsermt/bergamot-translator/worker/", import.meta.url);
const target = new URL("../vendor/bergamot/", import.meta.url);

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
for (const file of ["bergamot-translator-worker.js", "bergamot-translator-worker.wasm"]) {
  await cp(new URL(file, source), new URL(file, target));
}
