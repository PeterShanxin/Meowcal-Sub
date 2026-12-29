#!/usr/bin/env node
// Stands in for Core's translation where the AI model cannot run. It speaks Core's protocol and
// answers with prepared text, so nothing measured with it says how fast or good translation is.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const prepared = JSON.parse(readFileSync(new URL("fixtures/lines.zh.json", import.meta.url)));
const model = process.env.MEOWCAL_STAND_IN_MODEL;
const LANGUAGES = [
  { tag: "zh-Hans", translation: true, promptName: { zh: "中文", en: "Chinese" } },
  { tag: "ja", translation: true, promptName: { zh: "日语", en: "Japanese" } },
  { tag: "en", translation: true, promptName: { zh: "英语", en: "English" } },
];

const methods = {
  hello: ({ expectedVersion }) => ({ version: expectedVersion, api: 1, model: "stand-in" }),
  status: () => ({
    installed: model !== "missing",
    acceleration: process.env.MEOWCAL_STAND_IN_BACKEND ?? "cpu",
  }),
  languages: () => ({ languages: LANGUAGES }),
  async ready() {
    if (model === "slow") await new Promise((resolve) => setTimeout(resolve, 60_000));
    return {};
  },
  // It cannot read pictures. This only lets the program start for tests of page subtitles.
  ocrInitialize: () => ({}),
  async complete({ request }) {
    const [{ content }] = request.messages;
    const line = content.slice(content.indexOf("\n\n") + 2);
    if (line.startsWith("SLOW")) await new Promise((resolve) => setTimeout(resolve, 900));
    if (line.startsWith("BROKEN")) throw new Error("RUNTIME_ERROR");
    const text = prepared[line] ?? `[译] ${line}`;
    return { choices: [{ message: { role: "assistant", content: text } }] };
  },
};

if (process.argv.includes("--version-json")) {
  console.log(JSON.stringify({ version: "0.0.0", api: 1 }));
  process.exit();
}

// Core also ends in the middle of a request when its input closes.
const input = createInterface({ input: process.stdin }).on("close", () => process.exit());
for await (const request of input) {
  const { id, method, params } = JSON.parse(request);
  let answer;
  try {
    answer = { result: await methods[method](params) };
  } catch (error) {
    answer = { error: { code: error.message, message: "" } };
  }
  process.stdout.write(`${JSON.stringify({ id, ...answer })}\n`);
}
