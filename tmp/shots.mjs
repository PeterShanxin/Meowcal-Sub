import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, cpSync } from "node:fs";
const out = process.argv[2]; mkdirSync(out, { recursive: true });
let log = "";
for (const [flow, only] of [["first-run", "home,tour-find-1,tour-find-2,tour-find-3,home-find"], ["settings", "theme"], ["updates", "new-themes"]]) {
  const r = spawnSync(process.execPath, ["scripts/user-flows/capture.mjs", "--flow", flow, "--only", only, "--out", ".local/f"], { encoding: "utf8" });
  log += r.stdout + r.stderr.split("\n").filter((l) => !/Warning|ES module|"type"|trace-warn/.test(l)).join("\n");
}
cpSync(".local/f", out, { recursive: true }); writeFileSync(`${out}/errors.txt`, log);
