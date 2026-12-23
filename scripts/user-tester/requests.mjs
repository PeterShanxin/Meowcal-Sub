// Collects the screens that paused testers are waiting for, as recording jobs.
//
//   node scripts/user-tester/requests.mjs <run dir> [<run dir> …] > jobs.json

import { readFile } from "node:fs/promises";
import path from "node:path";
import { Recording } from "./recording.mjs";

/** Actions to spend on what the new screens offer, so testers pause less often. */
const LOOK_AHEAD = "30";
const jobs = new Map();
for (const directory of process.argv.slice(2)) {
  const visit = JSON.parse(await readFile(path.join(directory, "run.json"), "utf8"));
  if (!visit.request || visit.ended) continue;
  const { scenario, plant } = await Recording.load(visit.recording);
  const name = path.basename(visit.recording);
  const job = jobs.get(name) ?? { name, scenario, plant, budget: LOOK_AHEAD, requests: [] };
  const { from, actions } = visit.request;
  const wanted = JSON.stringify({ from, actions });
  if (!job.requests.some((request) => JSON.stringify(request) === wanted))
    job.requests.push({ from, actions });
  jobs.set(name, job);
}
console.log(JSON.stringify([...jobs.values()]));
