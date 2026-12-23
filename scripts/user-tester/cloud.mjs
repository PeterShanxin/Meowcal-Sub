// Records in a GitHub runner, for a session that has no browser of its own.
//
//   node scripts/user-tester/cloud.mjs --jobs <file.json> [--ref <branch>] [--into <directory>]
//   node scripts/user-tester/cloud.mjs --run <run id> [--into <directory>]
//
// A job is { name, scenario, plant?, budget?, requests? }. Recordings with the
// same name are merged into the ones that are already in the directory.

import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { Recording } from "./recording.mjs";

const run = promisify(execFile);
const WORKFLOW = "user-tester.yml";
const LOOK_AGAIN_MS = 15_000;

const { values } = parseArgs({
  options: {
    jobs: { type: "string" },
    run: { type: "string" },
    ref: { type: "string", default: "main" },
    into: { type: "string", default: ".local/user-tester/recordings" },
  },
});
const into = path.resolve(values.into);

async function github(...args) {
  const { stdout } = await run("gh", ["api", ...args], { maxBuffer: 1 << 30 });
  return stdout;
}
const read = async (address) => JSON.parse(await github(address));
const pause = () => new Promise((done) => setTimeout(done, LOOK_AGAIN_MS));

/** Starts the workflow and finds the run that it became. */
async function dispatch() {
  const jobs = JSON.stringify(JSON.parse(await readFile(values.jobs, "utf8")));
  const since = new Date(Date.now() - 5000).toISOString();
  const address = `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}`;
  await github(
    "-X",
    "POST",
    `${address}/dispatches`,
    "-f",
    `ref=${values.ref}`,
    "-f",
    `inputs[jobs]=${jobs}`,
  );
  for (let tries = 0; tries < 20; tries += 1) {
    await pause();
    const { workflow_runs: runs } = await read(
      `${address}/runs?event=workflow_dispatch&branch=${encodeURIComponent(values.ref)}&created=>=${since}`,
    );
    if (runs.length) return runs[0].id;
  }
  throw new Error("GitHub did not start the run.");
}

async function unpack(log, name) {
  // GitHub joins a long log from parts, and each part starts with a byte order mark.
  const lines = log
    .replaceAll("\uFEFF", "")
    .split("\n")
    .map((line) => line.replace(/^\S+Z /, "").trimEnd());
  const from = lines.lastIndexOf("BEGIN RECORDING");
  const to = lines.lastIndexOf("END RECORDING");
  for (const line of lines.filter((text) =>
    /^(unstable|broken|The obvious|[\w-]+: \d+ screens)/.test(text),
  ))
    console.log(`${name}: ${line}`);
  if (from < 0 || to < from) throw new Error(`${name} has no recording in its log.`);
  const scratch = await mkdtemp(path.join(tmpdir(), "user-tester-"));
  try {
    await writeFile(
      path.join(scratch, "all.tgz"),
      Buffer.from(lines.slice(from + 1, to).join(""), "base64"),
    );
    await run("tar", ["-xzf", "all.tgz"], { cwd: scratch });
    for (const entry of await readdir(scratch, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const target = path.join(into, entry.name);
      const recording = await Recording.load(path.join(scratch, entry.name));
      const known = await Recording.load(target).catch(() => null);
      await cp(path.join(scratch, entry.name, "pictures"), path.join(target, "pictures"), {
        recursive: true,
      });
      if (known) known.merge(recording);
      await (known ?? recording).save(target);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const id = values.run ?? (await dispatch());
console.log(`Run ${id}`);
const done = new Set();
let failed = 0;
for (let running = true; running;) {
  const { status } = await read(`repos/{owner}/{repo}/actions/runs/${id}`);
  running = status !== "completed";
  const { jobs } = await read(`repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100`);
  for (const job of jobs) {
    if (!job.name.startsWith("Record ") || job.status !== "completed" || done.has(job.id)) continue;
    done.add(job.id);
    const log = await github(`repos/{owner}/{repo}/actions/jobs/${job.id}/logs`);
    await unpack(log, job.name).catch((error) => {
      failed += 1;
      console.error(`${error.message}\n${log.split("\n").slice(-60).join("\n").slice(-4000)}`);
    });
  }
  if (running) await pause();
}
process.exitCode = failed ? 1 : 0;
