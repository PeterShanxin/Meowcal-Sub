// Places a flow on the canvas. Each stage is a lane. The main path runs left to
// right along the top of its lane; choices and then problems hang below the
// step they start from, in columns of at most MAX_ROWS cards.

import { mainPath } from "./flow.mjs";

export const CARD = {
  width: 340,
  /** Room above a branch card for its trigger. */
  trigger: 52,
  /** Title below the picture. */
  caption: 58,
  /** One row of links to other steps. */
  link: 30,
};
const GAP = { main: 190, column: 56, row: 34, indent: 44, lane: 150 };
const LANE = { title: 150, padding: 56 };
const MAX_ROWS = 2;
const NO_PICTURE = 150;

/** The card's height, given its picture's width divided by its height. */
function cardHeight(node, ratio, links) {
  const picture = node.shot ? CARD.width / ratio : NO_PICTURE;
  return Math.round(picture + CARD.caption + links * CARD.link);
}

/**
 * `ratios` maps a node id to its picture's aspect ratio.
 * Returns the world size, the lanes, and each card's place.
 */
export function layoutFlow(flow, ratios = {}) {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const tree = flow.edges.filter((edge) => edge.kind !== "link");
  const main = new Set(mainPath(flow));
  const cards = {};
  const size = (id) => {
    const links = flow.edges.filter((edge) => edge.from === id && edge.kind === "link").length;
    return cardHeight(byId.get(id), ratios[id] ?? 1.36, links);
  };
  const branches = (id, kind) =>
    tree
      .filter((edge) => edge.from === id && edge.kind === kind && !main.has(edge.to))
      .map((edge) => edge.to)
      .filter((child) => byId.get(child).stage === byId.get(id).stage);

  /** Places a branch card and, to its right, what follows from it. */
  function placeBranch(id, x, y) {
    cards[id] = { x, y: y + CARD.trigger, width: CARD.width, height: size(id) };
    let right = x + CARD.width;
    let bottom = cards[id].y + cards[id].height;
    for (const child of [...branches(id, "option"), ...branches(id, "problem")]) {
      const placed = placeBranch(child, right + GAP.column, y);
      right = placed.right;
      bottom = Math.max(bottom, placed.bottom);
    }
    return { right, bottom };
  }

  function placeColumns(ids, x, y) {
    let right = x;
    let bottom = y;
    for (let index = 0; index < ids.length; index += MAX_ROWS) {
      let top = y;
      const left = index === 0 ? x : right + GAP.column;
      for (const id of ids.slice(index, index + MAX_ROWS)) {
        const placed = placeBranch(id, left, top);
        right = Math.max(right, placed.right);
        top = placed.bottom + GAP.row;
        bottom = Math.max(bottom, placed.bottom);
      }
    }
    return { right, bottom };
  }

  const lanes = [];
  let laneTop = 0;
  let worldWidth = 0;
  for (const stage of flow.stages) {
    const nodes = flow.nodes.filter((node) => node.stage === stage.id);
    const row = nodes.filter((node) => main.has(node.id)).map((node) => node.id);
    const top = laneTop + LANE.title;
    const rowHeight = Math.max(0, ...row.map(size));
    let x = LANE.padding;
    let bottom = top + rowHeight;
    for (const id of row) {
      cards[id] = { x, y: top, width: CARD.width, height: size(id), main: true };
      let right = x + CARD.width;
      let left = x + GAP.indent;
      for (const kind of ["option", "problem"]) {
        const ids = branches(id, kind);
        if (!ids.length) continue;
        const placed = placeColumns(ids, left, top + rowHeight + GAP.row);
        left = placed.right + GAP.column;
        right = Math.max(right, placed.right);
        bottom = Math.max(bottom, placed.bottom);
      }
      x = Math.max(x + CARD.width + GAP.main, right + GAP.column);
    }
    // A step that starts from another stage's choice opens a row of its own.
    for (const { id } of nodes) {
      if (cards[id]) continue;
      const placed = placeBranch(id, LANE.padding, bottom + GAP.row * 2);
      bottom = placed.bottom;
      x = Math.max(x, placed.right + GAP.main);
    }
    const rowEnd = row.length ? cards[row.at(-1)].x + CARD.width + LANE.padding : 0;
    const width = Math.max(x, rowEnd);
    lanes.push({ id: stage.id, x: 0, y: laneTop, width, height: bottom + LANE.padding - laneTop });
    worldWidth = Math.max(worldWidth, width);
    laneTop = bottom + LANE.padding + GAP.lane;
  }
  const height = laneTop - GAP.lane;
  return { width: worldWidth, height, lanes, cards, routes: drawRoutes(tree, cards, lanes, byId) };
}

/** A line, an arrow tip, and a place for the trigger of every edge of the tree. */
function drawRoutes(tree, cards, lanes, byId) {
  const lane = (id) => lanes.find((candidate) => candidate.id === byId.get(id).stage);
  return tree.map((edge) => {
    const from = cards[edge.from];
    const to = cards[edge.to];
    const tip = { x: to.x - 5, y: to.y + 100 };
    const above = {
      x: to.x,
      y: to.y - CARD.trigger,
      width: to.width,
      height: CARD.trigger - 8,
    };
    const right = from.x + from.width;

    if (lane(edge.from) !== lane(edge.to)) {
      // Leave between the lanes, then come down the left margin.
      if (edge.kind !== "main") {
        const { y, height } = lane(edge.from);
        // A branch can have another one below it, so leave it on the left.
        const start = from.main
          ? `M${from.x + 20} ${from.y + from.height}`
          : `M${from.x} ${from.y + from.height - 20}H${from.x - 12}`;
        return {
          edge,
          tip,
          path: `${start}V${y + height + 12}H14V${tip.y}H${tip.x}`,
          label: above,
        };
      }
      const gap = lane(edge.to).y - GAP.lane / 2;
      return {
        edge,
        tip,
        path: `M${right + 5} ${from.y + 100}H${lane(edge.from).width - 28}V${gap}H30V${tip.y}H${tip.x}`,
        label: { x: 52, y: gap - 52, width: 700, height: 44 },
      };
    }
    const trunk = from.x + 20;
    if (from.main === to.main && Math.abs(from.y - to.y) < 1 && to.x > right) {
      const between = Object.values(cards).filter(
        (card) => Math.abs(card.y - to.y) < 1 && card.x > from.x && card.x < to.x,
      );
      // Another step stands between the two: pass below it, not behind it.
      if (!from.main && between.length) {
        const below = Math.max(...[from, ...between].map((card) => card.y + card.height));
        return {
          edge,
          tip,
          path: `M${trunk} ${from.y + from.height + 4}V${below + GAP.row / 2}H${to.x - 24}V${tip.y}H${tip.x}`,
          label: above,
        };
      }
      // Side by side, on the same row of pictures.
      return {
        edge,
        tip,
        path: `M${right + 5} ${tip.y}H${tip.x}`,
        label: from.main
          ? { x: right + 14, y: tip.y - 142, width: GAP.main - 40, height: 134 }
          : above,
      };
    }
    // Below: down from the parent, along the top of the branches, into the card.
    const branches = from.y + from.height + GAP.row / 2;
    return {
      edge,
      tip,
      path: `M${trunk} ${from.y + from.height + 4}V${branches}H${to.x - 24}V${tip.y}H${tip.x}`,
      label: above,
    };
  });
}
