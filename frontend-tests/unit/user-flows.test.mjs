import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flowProblems, toMarkdown, toMermaid } from "../../scripts/user-flows/flow.mjs";
import { CARD, layoutFlow } from "../../scripts/user-flows/layout.mjs";

const documents = new URL("../../docs/user-flows/", import.meta.url);
const read = (file) => readFileSync(new URL(file, documents), "utf8");
const flows = readdirSync(documents)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(read(file)));
const text = (value) => ({ en: value, zh: value });

const overlap = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function smallFlow(change = () => {}) {
  const flow = {
    id: "small",
    title: text("Small"),
    description: text("A flow for this test."),
    start: "open",
    goal: "done",
    stages: [
      { id: "one", title: text("One") },
      { id: "two", title: text("Two") },
    ],
    nodes: [
      { id: "open", stage: "one", title: text("Open"), note: text("Note"), shot: "app" },
      { id: "help", stage: "one", title: text("Help"), note: text("Note"), shot: "app" },
      { id: "broken", stage: "one", title: text("Broken"), note: text("Note") },
      { id: "done", stage: "two", title: text('A "done" screen'), note: text("Note"), shot: "app" },
    ],
    edges: [
      { from: "open", to: "done", kind: "main", when: text("Next") },
      { from: "open", to: "help", kind: "option", when: text("Asks") },
      { from: "open", to: "broken", kind: "problem", when: text("Fails") },
      { from: "help", to: "open", kind: "link", when: text("Back") },
    ],
  };
  change(flow);
  return flow;
}

describe.each(flows.map((flow) => [flow.id, flow]))("the %s flow", (id, flow) => {
  it("is valid and its document is up to date", () => {
    expect(flowProblems(flow)).toEqual([]);
    expect(read(`${id}.md`).replaceAll("\r\n", "\n")).toBe(toMarkdown(flow));
  });

  it("keeps triggers clear of the cards", () => {
    const { cards, routes } = layoutFlow(flow);
    for (const { edge, label } of routes)
      for (const [card, place] of Object.entries(cards))
        expect(overlap(label, place), `${edge.from} to ${edge.to} over ${card}`).toBe(false);
  });

  it("runs every line around the pictures", () => {
    const { cards, routes } = layoutFlow(flow);
    const crossed = routes.flatMap(({ edge, path }) => {
      let [x, y] = path
        .match(/^M(\S+) ([^HV]+)/)
        .slice(1)
        .map(Number);
      const lines = [...path.matchAll(/([HV])([^HV]+)/g)].map(([, direction, value]) => {
        const [fromX, fromY] = [x, y];
        if (direction === "H") x = Number(value);
        else y = Number(value);
        return {
          x: Math.min(fromX, x),
          y: Math.min(fromY, y),
          width: Math.abs(x - fromX),
          height: Math.abs(y - fromY),
        };
      });
      return Object.entries(cards)
        .filter(([, card]) => lines.some((line) => overlap(line, card)))
        .map(([card]) => `${edge.from} to ${edge.to} behind ${card}`);
    });
    expect(crossed).toEqual([]);
  });
});

describe("flow checks", () => {
  it("accepts a complete flow", () => {
    expect(flowProblems(smallFlow())).toEqual([]);
  });

  it.each([
    ["an unknown stage", (flow) => (flow.nodes[1].stage = "three"), /unknown stage: three/],
    ["a missing translation", (flow) => (flow.nodes[1].title.zh = " "), /title and a note/],
    ["a stage without a title", (flow) => (flow.stages[0].title = {}), /Stage one needs/],
    ["an unknown picture source", (flow) => (flow.nodes[1].shot = "photo"), /source: photo/],
    ["a bad id", (flow) => (flow.nodes[1].id = "Help Me"), /hyphenated id/],
    ["a repeated node", (flow) => flow.nodes.push(flow.nodes[1]), /help is listed twice/],
    ["an edge to nowhere", (flow) => (flow.edges[1].to = "nowhere"), /missing node/],
    ["an unreachable node", (flow) => flow.edges.splice(1, 1), /help cannot be reached/],
    [
      "a loop that nothing leads to",
      (flow) => {
        flow.edges[1].from = "broken";
        flow.edges[2].from = "help";
      },
      /help cannot be reached/,
    ],
    ["an unknown edge kind", (flow) => (flow.edges[3].kind = "maybe"), /unknown kind: maybe/],
    ["an edge without a trigger", (flow) => (flow.edges[1].when = {}), /needs a trigger/],
    ["a repeated edge", (flow) => flow.edges.push(flow.edges[3]), /open is listed twice/],
    ["two parents", (flow) => (flow.edges[3].kind = "option"), /open has two parents/],
    ["a path that misses the goal", (flow) => (flow.goal = "help"), /not at the goal help/],
  ])("reports %s", (_, change, message) => {
    expect(flowProblems(smallFlow(change)).join("\n")).toMatch(message);
  });
});

describe("Mermaid", () => {
  it("draws each kind of edge and escapes quotes", () => {
    const chart = toMermaid(smallFlow());
    expect(chart).toContain('done["A #quot;done#quot; screen"]');
    expect(chart).toContain('open ==>|"Next"| done');
    expect(chart).toContain('open -->|"Asks"| help');
    expect(chart).toContain('open -.->|"Fails"| broken');
  });
});

describe("the canvas layout", () => {
  it.each([["the small flow", smallFlow()], ...flows.map((flow) => [flow.id, flow])])(
    "places every card of %s in its lane without overlap",
    (_, flow) => {
      const { cards, lanes, routes, width, height } = layoutFlow(flow);
      const places = flow.nodes.map((node) => ({ ...cards[node.id], id: node.id, node }));
      for (const place of places) {
        const lane = lanes.find((candidate) => candidate.id === place.node.stage);
        expect(place.width, place.id).toBe(CARD.width);
        expect(place.y, place.id).toBeGreaterThanOrEqual(lane.y);
        expect(place.y + place.height, place.id).toBeLessThanOrEqual(lane.y + lane.height);
        expect(place.x + place.width, place.id).toBeLessThanOrEqual(width);
        expect(place.y + place.height, place.id).toBeLessThanOrEqual(height);
        for (const other of places)
          if (other !== place)
            expect(overlap(place, other), `${place.id}, ${other.id}`).toBe(false);
      }
      expect(routes).toHaveLength(flow.edges.filter((edge) => edge.kind !== "link").length);
    },
  );

  it("places a stage that has no step on the main path", () => {
    const flow = smallFlow((draft) => {
      draft.stages.push({ id: "aside", title: text("Aside") });
      draft.nodes.find((node) => node.id === "help").stage = "aside";
    });
    expect(flowProblems(flow)).toEqual([]);
    const { cards, lanes, height } = layoutFlow(flow);
    const lane = lanes.find((candidate) => candidate.id === "aside");
    expect(cards.help.y).toBeGreaterThanOrEqual(lane.y);
    expect(cards.help.y + cards.help.height).toBeLessThanOrEqual(lane.y + lane.height);
    expect(Number.isFinite(height)).toBe(true);
  });
});
