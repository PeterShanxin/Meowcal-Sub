// A user flow is data: docs/user-flows/<flow>.json. This module checks that data
// and turns it into the Mermaid document beside it. See docs/user-flows/README.md.

export const LOCALES = ["en", "zh"];
export const SHOT_SOURCES = ["app", "installer", "site", "mockup"];
export const EDGE_KINDS = ["main", "option", "problem", "link"];

const hasText = (value) => LOCALES.every((locale) => value?.[locale]?.trim());

/** Everything wrong with a flow, as sentences. An empty list means it is valid. */
export function flowProblems(flow) {
  const problems = [];
  const nodes = new Map();
  const stages = new Set(flow.stages.map((stage) => stage.id));
  for (const stage of flow.stages)
    if (!hasText(stage.title)) problems.push(`Stage ${stage.id} needs a title in en and zh.`);

  for (const node of flow.nodes) {
    if (nodes.has(node.id)) problems.push(`Node ${node.id} is listed twice.`);
    nodes.set(node.id, node);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(node.id))
      problems.push(`Node ${node.id} needs a lowercase, hyphenated id.`);
    if (!stages.has(node.stage))
      problems.push(`Node ${node.id} is in an unknown stage: ${node.stage}.`);
    if (!hasText(node.title) || !hasText(node.note))
      problems.push(`Node ${node.id} needs a title and a note in en and zh.`);
    if (node.shot && !SHOT_SOURCES.includes(node.shot))
      problems.push(`Node ${node.id} has an unknown picture source: ${node.shot}.`);
  }

  const placed = new Set([flow.start]);
  const pairs = new Set();
  for (const edge of flow.edges) {
    const name = `${edge.from} to ${edge.to}`;
    if (!nodes.has(edge.from) || !nodes.has(edge.to))
      problems.push(`Edge ${name} names a missing node.`);
    if (!EDGE_KINDS.includes(edge.kind))
      problems.push(`Edge ${name} has an unknown kind: ${edge.kind}.`);
    if (!hasText(edge.when)) problems.push(`Edge ${name} needs a trigger in en and zh.`);
    if (pairs.has(name)) problems.push(`Edge ${name} is listed twice.`);
    pairs.add(name);
    if (edge.kind !== "link") {
      if (placed.has(edge.to))
        problems.push(`Node ${edge.to} has two parents. Make one of the edges a link.`);
      placed.add(edge.to);
    }
  }
  // A Set also visits what is added while it is read.
  const reached = new Set([flow.start]);
  for (const id of reached)
    for (const edge of flow.edges)
      if (edge.from === id && edge.kind !== "link") reached.add(edge.to);
  for (const id of nodes.keys())
    if (!reached.has(id)) problems.push(`Node ${id} cannot be reached.`);

  const path = mainPath(flow);
  if (path.at(-1) !== flow.goal)
    problems.push(`The main path ends at ${path.at(-1)}, not at the goal ${flow.goal}.`);
  return problems;
}

/** The node ids from the start to the goal along the main edges. */
export function mainPath(flow) {
  const next = new Map(
    flow.edges.filter((edge) => edge.kind === "main").map((edge) => [edge.from, edge.to]),
  );
  const path = [];
  for (let id = flow.start; id && !path.includes(id); id = next.get(id)) path.push(id);
  return path;
}

const label = (text) => text.replaceAll('"', "#quot;");
const key = (id) => id.replaceAll("-", "_");

const ARROWS = { main: "==>", option: "-->", problem: "-.->", link: "-->" };

/** A Mermaid flowchart of the flow, one subgraph for each stage. */
export function toMermaid(flow, locale = "en") {
  const lines = ["flowchart TB"];
  for (const stage of flow.stages) {
    lines.push(`  subgraph ${key(stage.id)}_stage["${label(stage.title[locale])}"]`);
    for (const node of flow.nodes)
      if (node.stage === stage.id)
        lines.push(`    ${key(node.id)}["${label(node.title[locale])}"]`);
    lines.push("  end");
  }
  for (const edge of flow.edges)
    lines.push(
      `  ${key(edge.from)} ${ARROWS[edge.kind]}|"${label(edge.when[locale])}"| ${key(edge.to)}`,
    );
  return lines.join("\n");
}

/** The generated Markdown document of a flow. */
export function toMarkdown(flow) {
  const rows = flow.nodes.map(
    (node) =>
      `| \`${node.id}\` | ${node.title.en} | ${node.title.zh} | ${node.shot ?? "none"} | ${node.note.en} |`,
  );
  return [
    `# ${flow.title.en}`,
    "",
    `<!-- Generated from ${flow.id}.json by scripts/user-flows/check.mjs --write. Do not edit. -->`,
    "",
    flow.description.en,
    "",
    "Thick arrows are the main path, thin arrows are choices, and dotted arrows are problems.",
    "",
    "```mermaid",
    toMermaid(flow),
    "```",
    "",
    "| Node | Screen | Screen in Chinese | Picture | What the user sees |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
