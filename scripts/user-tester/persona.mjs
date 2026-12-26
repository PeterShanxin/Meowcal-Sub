// Who plays, and what the agent that plays them is told.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scenarios, situation } from "./scenarios.mjs";
import { ACTIONS } from "./visit.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** `like` names another persona whose traits this one has too, unless it says otherwise. */
export async function loadPersona(id) {
  const file = path.join(here, "personas", `${id}.json`);
  const { like, ...own } = JSON.parse(await readFile(file, "utf8"));
  return like ? { ...(await loadPersona(like)), ...own } : own;
}

/** The text for the agent. `play` is the only command that it may use. */
export async function instructions(persona, play) {
  const lines = [
    persona.who,
    `You speak: ${persona.speaks}.`,
    `What you want: ${persona.goal}`,
    `Your habits: ${persona.habits.join(" ")}`,
    `What you never do: ${persona.never.join(" ")}`,
  ];
  const hands = persona.hands ?? Object.keys(ACTIONS);
  const template = await readFile(path.join(here, "prompt.md"), "utf8");
  return template
    .replace("{persona}", () => lines.join("\n"))
    .replace("{situation}", () => situation(scenarios[persona.scenario]))
    .replace("{actions}", () => hands.map((verb) => `- ${ACTIONS[verb]}`).join("\n"))
    .replaceAll("{play}", () => play);
}
