// Where the flows are.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { repositoryRoot } from "./native-app.mjs";

const directory = path.join(repositoryRoot, "docs/user-flows");

/** The id of every flow. */
export async function flowIds() {
  const files = await readdir(directory);
  return files.filter((name) => name.endsWith(".json")).map((name) => path.basename(name, ".json"));
}

export async function readFlow(id) {
  return JSON.parse(await readFile(path.join(directory, `${id}.json`), "utf8"));
}
