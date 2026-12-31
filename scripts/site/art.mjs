// The site's drawings, made with the pencil and the drawings of the app's own theme in
// scripts/illustrations/. Each one becomes one SVG file whose colours are the custom
// properties `--art-*` of the page that shows it, so a drawing follows the page into the
// dark. The moving groups of a drawing are elements of their own in the page, and the
// stylesheet moves them.

import { Sketch, oval } from "../illustrations/pencil.mjs";
import { drawings as greetings } from "../illustrations/drawings-greetings.mjs";
import { drawings as moments } from "../illustrations/drawings-moments.mjs";

const drawings = { ...greetings, ...moments };

/** A drawing of the app, cut to `box`, without the groups in `without`. */
const fromApp = (name, box, without = []) => ({
  name,
  box,
  draw(sketch) {
    drawings[name](sketch);
    sketch.parts = sketch.parts.filter((part) => !without.includes(part.group));
  },
});

// The bubbles are empty: the page sets real words into them.
const birds = {
  name: "birds",
  box: [20, 16, 372, 296],
  draw(sketch) {
    const { line, group } = sketch;
    let bubble = false;
    sketch.group = (name, draw) => {
      bubble = name.startsWith("say");
      group.call(sketch, name, draw);
      bubble = false;
    };
    sketch.line = (points, options) =>
      bubble && options?.taper ? sketch : line.call(sketch, points, options);
    drawings.birds(sketch);
  },
};

/** The cat from the box, looking over the edge of a picture. */
const peek = {
  box: [96, 70, 216, 156],
  draw(sketch) {
    const head = [
      [132, 206],
      [130, 164],
      [136, 140],
      [146, 124, 1],
      [147, 102],
      [155, 78, 1],
      [172, 90],
      [186, 107, 1],
      [204, 104],
      [222, 107, 1],
      [238, 90],
      [255, 78, 1],
      [262, 102],
      [263, 124, 1],
      [272, 142],
      [276, 166],
      [272, 206],
    ];
    sketch.fill(head, { color: "solid", grain: 0.35, angle: 78 });
    sketch.line(head, { w: 4.2, dry: 0.3 });
    for (const x of [178, 232]) sketch.fill(oval(x, 156, 17, 17), { color: "eye", edge: 0.4 });
    sketch.group("eyes", () => {
      for (const x of [178, 232]) sketch.fill(oval(x, 163, 8, 9), { color: "pupil", edge: 0.3 });
    });
    const nose = [
      [199, 176],
      [205, 174],
      [211, 176],
      [205, 182],
    ];
    sketch.fill(nose, { color: "crease", edge: 0.2 });
    for (const [from, side] of [
      [134, -1],
      [274, 1],
    ]) {
      for (const [y, drop] of [
        [172, -4],
        [181, 6],
      ]) {
        const whisker = [
          [from, y],
          [from + side * 16, y + drop / 4],
          [from + side * 32, y + drop],
        ];
        sketch.line(whisker, { w: 3, taper: [0.8, 0.2], dry: 0.2 });
      }
    }
    for (const x of [150, 258]) {
      const paw = [
        [x - 19, 214],
        [x - 18, 200],
        [x - 8, 191],
        [x + 7, 191],
        [x + 18, 200],
        [x + 19, 214],
        [x + 12, 223],
        [x + 4, 220],
        [x - 3, 224],
        [x - 12, 222],
      ];
      sketch.fill(paw, { color: "eye" });
      sketch.line(paw, { w: 3.4, closed: true, dry: 0.3, color: "pupil" });
      for (const toe of [x - 6, x + 6]) {
        const crease = [
          [toe, 212],
          [toe, 219],
        ];
        sketch.line(crease, { w: 2.6, dry: 0, color: "pupil" });
      }
    }
  },
};

/** The projector's light, rough at its edges. */
const cone = {
  box: [0, 0, 900, 440],
  stretch: true,
  draw(sketch) {
    const light = [
      [0, 196, 1],
      [300, 120],
      [620, 52],
      [896, 4, 1],
      [900, 220],
      [896, 436, 1],
      [600, 372],
      [300, 298],
      [0, 232, 1],
    ];
    sketch.fill(light, { color: "light", grain: 0.05, angle: 2, edge: 2.4 });
  },
};

/** A pencil line around a picture of `w` by `h`. */
const frame = (w, h, weight) => ({
  box: [-8, -8, w + 16, h + 16],
  stretch: true,
  draw(sketch) {
    const edge = [
      [2, 1, 1],
      [w * 0.3, -2],
      [w * 0.7, 1],
      [w - 1, 0, 1],
      [w + 2, h * 0.4],
      [w, h - 1, 1],
      [w * 0.6, h + 2],
      [w * 0.25, h - 1],
      [1, h + 1, 1],
      [-2, h * 0.55],
      [2, 1, 1],
    ];
    sketch.line(edge, { w: weight, wobble: 1 });
  },
});

/** The line that a scene stands on. */
const ground = (w) => ({
  box: [0, 0, w, 14],
  stretch: true,
  draw(sketch) {
    const line = [[0, 7]];
    for (let x = 90; x < w; x += 90) line.push([x, 7 + ((x / 90) % 3) - 1]);
    line.push([w, 7]);
    sketch.line(line, { w: 3.6, taper: [0.1, 0.1], wobble: 1 });
  },
});

function perforation(sketch, x, y, a, b) {
  const hole = [
    [x - a, y - b, 1],
    [x + a, y - b, 1],
    [x + a, y + b, 1],
    [x - a, y + b, 1],
    [x - a, y - b],
  ];
  sketch.line(hole, { w: 2.4, dry: 0.2, wobble: 0.5 });
}

/** One frame of a film that runs across the page. */
const filmAcross = {
  box: [0, 0, 400, 290],
  draw(sketch) {
    const [w, h] = [400, 290];
    for (const y of [3, h - 3]) {
      const edge = [
        [0, y],
        [w / 3, y + 0.8],
        [w * 0.7, y - 0.6],
        [w, y],
      ];
      sketch.line(edge, { w: 4, taper: [1, 1] });
    }
    for (let i = 0; i < 9; i += 1) {
      for (const y of [16.5, h - 16.5]) perforation(sketch, 22.2 + i * 44.45, y, 7, 5.5);
    }
    const cut = [
      [0, 34],
      [1, h / 2],
      [0, h - 34],
    ];
    sketch.line(cut, { w: 3.6, taper: [1, 1] });
  },
};

/** One frame of a film that runs down a phone, as long as the words beside it. */
const filmDown = {
  box: [0, 0, 300, 250],
  stretch: true,
  draw(sketch) {
    const [w, h] = [300, 250];
    for (const x of [3, w - 3]) {
      const edge = [
        [x, 0],
        [x - 0.8, h / 2],
        [x, h],
      ];
      sketch.line(edge, { w: 3.4, taper: [1, 1] });
    }
    for (const x of [12.5, w - 12.5]) {
      for (const y of [21, 62, 104, 146, 188, 229]) perforation(sketch, x, y, 5, 6.5);
    }
    const cut = [
      [24, 0],
      [w / 2, 1],
      [w - 24, 0],
    ];
    sketch.line(cut, { w: 3, taper: [1, 1] });
  },
};

const ART = {
  audience: fromApp("watching", [34, 128, 300, 176], ["screen", "subtitle"]),
  birds,
  box: fromApp("box", [20, 62, 360, 252]),
  cup: fromApp("cup", [50, 0, 320, 304]),
  headphones: fromApp("headphones", [40, 0, 340, 312]),
  noodles: fromApp("noodles", [40, 0, 320, 304]),
  popcorn: fromApp("popcorn", [32, 48, 336, 266]),
  projector: fromApp("projector", [44, 20, 226, 292], ["beam"]),
  sleep: fromApp("sleep", [8, 0, 364, 320]),
  sofa: fromApp("sofa", [14, 84, 372, 230]),
  tangled: fromApp("tangled", [14, 24, 376, 288]),
  watching: fromApp("watching", [34, 0, 330, 304]),
  wheel: fromApp("wheel", [52, 12, 300, 300]),
  peek,
  cone,
  ground: ground(1200),
  "frame-screen": frame(640, 360, 4.2),
  "frame-style": frame(520, 428, 3.6),
  "frame-studio": frame(640, 427, 3.6),
  ...Object.fromEntries([1, 2, 3].map((cut) => [`film-${cut}`, filmAcross])),
  ...Object.fromEntries([1, 2, 3].map((cut) => [`film-down-${cut}`, filmDown])),
};

const made = new Map();

/** The drawing as a list of layers, each a still part or one moving group. */
function layers(id) {
  if (!made.has(id)) {
    const { name = id, draw } = ART[id];
    // The app seeds a drawing with its name, so a shared one comes out the same here.
    const seed = [...name].reduce((sum, letter) => sum * 31 + letter.codePointAt(0), 7);
    const sketch = new Sketch(seed);
    draw(sketch);
    const list = [];
    for (const part of sketch.parts) {
      if (part.group) list.push({ group: part.group, parts: part.parts });
      else if (list.length > 0 && !list.at(-1).group) list.at(-1).parts.push(part);
      else list.push({ parts: [part] });
    }
    made.set(id, list);
  }
  return made.get(id);
}

const paint = (parts) =>
  parts
    .map((part) =>
      part.parts
        ? `<g>${paint(part.parts)}</g>`
        : `<path style="fill:var(--art-${part.color})" d="${part.d}"/>`,
    )
    .join("");

/** Every drawing as `{ path, contents }` relative to the root of the site. */
export function renderArt() {
  return Object.keys(ART).map((id) => ({
    path: `assets/art/${id}.svg`,
    contents:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ART[id].box.join(" ")}">` +
      layers(id)
        .map(({ parts }, index) => `<g id="layer-${index}">${paint(parts)}</g>`)
        .join("") +
      "</svg>\n",
  }));
}

/** The markup that shows a drawing. `asset` turns a site path into a link. */
export function artMarkup(id, asset, className = "") {
  const { box, stretch } = ART[id];
  const uses = layers(id)
    .map(({ group }, index) => {
      const moving = group ? ` class="art-${group}"` : "";
      return `<use${moving} href="${asset(`assets/art/${id}.svg`)}#layer-${index}"/>`;
    })
    .join("");
  return (
    `<svg class="art${className && ` ${className}`}" viewBox="${box.join(" ")}"` +
    `${stretch ? ' preserveAspectRatio="none"' : ""} aria-hidden="true" focusable="false">${uses}</svg>`
  );
}
