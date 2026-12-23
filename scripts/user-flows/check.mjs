// Checks every flow in docs/user-flows, the recipes for its screens, and its
// generated Markdown document.
//
//   node scripts/user-flows/check.mjs [--write]

import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flowProblems, toMarkdown } from "./flow.mjs";

const directory = fileURLToPath(new URL("../../docs/user-flows/", import.meta.url));
const write = process.argv.includes("--write");
const problems = [];

for (const file of (await readdir(directory)).filter((name) => name.endsWith(".json"))) {
  const flow = JSON.parse(await readFile(path.join(directory, file), "utf8"));
  if (file !== `${flow.id}.json`) problems.push(`${file} holds the flow ${flow.id}.`);
  problems.push(...flowProblems(flow).map((problem) => `${file}: ${problem}`));
  const { screens } = await import(`./screens/${flow.id}.mjs`);
  const recipes = new Set(Object.keys(screens));
  for (const node of flow.nodes)
    if ((node.shot === "app") !== recipes.delete(node.id))
      problems.push(`${file}: Node ${node.id} needs a recipe only when its picture is "app".`);
  for (const id of recipes) problems.push(`screens/${flow.id}.mjs: ${id} is not in the flow.`);
  const document = path.join(directory, `${flow.id}.md`);
  const expected = toMarkdown(flow);
  if (write) await writeFile(document, expected, "utf8");
  else if ((await readFile(document, "utf8").catch(() => "")) !== expected)
    problems.push(`${flow.id}.md is out of date. Run npm run flows:check -- --write.`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("User flows are valid.");
