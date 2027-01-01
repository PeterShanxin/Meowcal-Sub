import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { buildUsageViews } from "./aggregate.mjs";
import { assertOutsideRepository } from "./paths.mjs";
import { renderDashboard } from "./render.mjs";
import { downloadsByChannel, parseCsv, summarizeReleases } from "./sources.mjs";
import { mergeUsage, parseUsageExport } from "./usage-export.mjs";

const run = promisify(execFile);
const REPOSITORY = "PeterShanxin/Meowcal-Sub";
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const HELP = `Usage: node scripts/adoption-dashboard/index.mjs --out <file.html> [sources]

  --out <file>          Output page; must be outside the repository.
  --usage-file <file>   A saved usage export (repeatable).
  --usage-month <YYYY-MM>
                        Fetch that month from the receiver (repeatable). Reads
                        MEOWCAL_FEEDBACK_URL and USAGE_EXPORT_TOKEN from the environment.
  --github              Read release download counts with the GitHub CLI (gh api).
  --partner-csv <file>  A Partner Center CSV export.
`;

async function fetchMonth(month, env, fetchImpl) {
  if (!MONTH.test(month)) throw new Error(`Invalid month ${month}; use YYYY-MM.`);
  const origin = env.MEOWCAL_FEEDBACK_URL;
  const token = env.USAGE_EXPORT_TOKEN;
  if (!origin || !token)
    throw new Error("Set MEOWCAL_FEEDBACK_URL and USAGE_EXPORT_TOKEN to fetch an export.");
  const url = new URL(`/v4/usage/export/${month}`, origin);
  if (url.protocol !== "https:") throw new Error("The usage receiver URL must use HTTPS.");
  const options = { headers: { Authorization: `Bearer ${token}` }, redirect: "error" };
  let response = await fetchImpl(url, options);
  if (response.status === 404) {
    response = await fetchImpl(new URL(`/v3/usage/export/${month}`, origin), options);
    if (response.status === 404)
      response = await fetchImpl(new URL(`/v2/usage/export/${month}`, origin), options);
    if (response.status === 404)
      response = await fetchImpl(new URL(`/v1/usage/export/${month}`, origin), options);
  }
  if (!response.ok)
    throw new Error(`The usage export request failed with status ${response.status}.`);
  return response.text();
}

async function ghReleases() {
  const { stdout } = await run(
    "gh",
    ["api", "--paginate", "--slurp", `repos/${REPOSITORY}/releases?per_page=100`],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(stdout).flat();
}

export async function main(
  argv,
  { env = process.env, fetchImpl = fetch, releases = ghReleases, now = () => new Date() } = {},
) {
  const { values } = parseArgs({
    args: argv,
    options: {
      out: { type: "string" },
      "usage-file": { type: "string", multiple: true },
      "usage-month": { type: "string", multiple: true },
      github: { type: "boolean" },
      "partner-csv": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help || !values.out) return HELP;
  const inputs = [...(values["usage-file"] ?? []), values["partner-csv"]].filter(Boolean);
  for (const input of inputs) assertOutsideRepository(input, "input");
  assertOutsideRepository(values.out, "output");

  const texts = [
    ...(await Promise.all((values["usage-file"] ?? []).map((file) => readFile(file, "utf8")))),
    ...(await Promise.all(
      (values["usage-month"] ?? []).map((month) => fetchMonth(month, env, fetchImpl)),
    )),
  ];
  const usage = texts.length ? buildUsageViews(mergeUsage(texts.map(parseUsageExport))) : null;
  const assets = values.github ? summarizeReleases(await releases()) : null;
  const store = values["partner-csv"] ? parseCsv(await readFile(values["partner-csv"])) : null;

  const page = renderDashboard({
    usage,
    github: assets && { assets, byChannel: downloadsByChannel(assets) },
    store,
    generatedAt: now().toISOString(),
  });
  await mkdir(path.dirname(path.resolve(values.out)), { recursive: true });
  await writeFile(values.out, page, "utf8");
  return `Wrote ${values.out}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (message) => console.log(message),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
