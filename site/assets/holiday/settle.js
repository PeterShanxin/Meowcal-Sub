// What lies on the top edge of an element: a bank of snow, or a scatter of confetti and
// petals. Both answer the same calls, in CSS pixels along the edge:
//   top(x)              how far above the edge the surface is
//   land(x, tint)       something falls on it; false when it is full there
//   push(from, to, way) a pointer passes over it; returns the bits that fly off
//   paint(pen, tone)    draws it; the edge is at y = base

const between = (low, high) => low + Math.random() * (high - low);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const SNOW = {
  light: { fill: "#FFFFFF", shade: "#DFE6F3", grain: "#8E9DBF", rim: "#B4C0DB" },
  dark: { fill: "#F0F0EE", shade: "#D3D6DC", grain: "#8F949F", rim: null },
};

// One tile of grain per colour and resolution, shared by every bank on the page.
const tiles = new Map();
function grain(pen, colour, ratio) {
  const key = colour + ratio;
  if (!tiles.has(key)) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = Math.round(200 * ratio);
    const dots = tile.getContext("2d");
    dots.scale(ratio, ratio);
    dots.fillStyle = colour;
    for (let count = 0; count < 5200; count += 1) {
      const size = between(0.4, 0.9);
      dots.globalAlpha = between(0.08, 0.42);
      dots.fillRect(Math.random() * 200, Math.random() * 200, size, size);
    }
    tiles.set(key, tile);
  }
  const pattern = pen.createPattern(tiles.get(key), "repeat");
  pattern.setTransform(new DOMMatrix().scale(1 / ratio));
  return pattern;
}

/** Snow with some depth to it. A pointer shovels it along, and it slumps where it is steep. */
export function bank({ width, radius, depth, clear, room }) {
  const STEP = 2;
  const THIN = 1.6; // What a shovel leaves behind.
  const STEEP = 1.5;
  const count = Math.max(2, Math.floor(width / STEP));
  const seed = Math.random() * 60;
  const at = (x) => clamp(Math.round(x / STEP), 0, count - 1);
  // The edge drops away at rounded corners, and the snow follows it.
  const drop = Array.from({ length: count }, (_, index) => {
    const inward = radius - Math.min(index, count - 1 - index) * STEP;
    return inward > 0 ? radius - Math.sqrt(Math.max(0, radius * radius - inward * inward)) : 0;
  });
  const full = drop.map((_, index) => {
    const x = index * STEP;
    const swell = 0.7 + 0.2 * Math.sin(x / 74 + seed) + 0.1 * Math.sin(x / 29 + seed * 2);
    const end = Math.min(x, width - x, clear(x));
    return depth * swell * Math.min(1, Math.sqrt(end / 18));
  });
  const hang = full.map(
    (deep, index) =>
      Math.min(4, deep * 0.22) * (0.6 + 0.4 * Math.sin((index * STEP) / 23 + seed * 3)),
  );
  const height = full.map((deep) => deep * 0.86);

  function slump() {
    for (let pass = 0; pass < 24; pass += 1) {
      for (let index = 0; index < count - 1; index += 1) {
        const slope = height[index] - height[index + 1];
        const slide = (Math.abs(slope) - STEEP) / 3;
        if (slide <= 0 || full[index] === 0 || full[index + 1] === 0) continue;
        height[index] -= Math.sign(slope) * slide;
        height[index + 1] += Math.sign(slope) * slide;
      }
    }
  }
  function heap(centre, amount, spread) {
    const reach = Math.ceil(spread * 2);
    let share = 0;
    const weights = [];
    for (let offset = -reach; offset <= reach; offset += 1) {
      const index = centre + offset;
      if (index < 0 || index >= count || full[index] === 0) continue;
      const weight = Math.exp(-((offset / spread) ** 2));
      weights.push([index, weight]);
      share += weight;
    }
    for (const [index, weight] of weights)
      height[index] = Math.min(most, height[index] + (amount * weight) / share);
  }

  const most = Math.max(depth, Math.min(depth * 1.9, room)); // Nothing is heaped higher than this.
  const base = most + 4;
  return {
    base,
    tall: base + 6 + radius,
    top: (x) => height[at(x)] - drop[at(x)],
    land(x) {
      const index = at(x);
      if (height[index] >= full[index]) return false;
      heap(index, 5, 4);
      slump();
      return true;
    },
    push(from, to, way) {
      const bits = [];
      const low = at(Math.min(from, to) - 13);
      const high = at(Math.max(from, to) + 13);
      let lifted = 0;
      for (let index = low; index <= high; index += 1) {
        const loose = height[index] - THIN;
        if (loose <= 0) continue;
        height[index] = THIN;
        lifted += loose;
        if (Math.random() < loose / 34)
          bits.push({ x: index * STEP, y: between(0, loose), tint: 0 });
      }
      if (!lifted) return bits;
      const kept = lifted * 0.82;
      const ahead = (side) => (side > 0 ? high + 7 : low - 7);
      for (const [side, part] of way > 0.05
        ? [[1, 1]]
        : way < -0.05
          ? [[-1, 1]]
          : [
              [1, 0.5],
              [-1, 0.5],
            ]) {
        const target = ahead(side);
        const room =
          target >= 0 && target < count && full[target] > 0 && height[target] < depth * 1.5;
        if (room) heap(target, kept * part, 9);
        // Off the end, or on to a heap that is already high, it is thrown instead.
        else
          for (let bit = 0; bit < Math.min(14, (kept * part) / 7); bit += 1)
            bits.push({ x: clamp(target, 0, count) * STEP, y: between(0, 12), tint: 0 });
      }
      slump();
      return bits;
    },
    paint(pen, tone, ratio) {
      const colours = SNOW[tone];
      const outline = new Path2D();
      const surface = new Path2D();
      for (let index = 0; index < count; index += 1) {
        const y = base + drop[index] - height[index];
        outline.lineTo(index * STEP, y);
        surface.lineTo(index * STEP, y);
      }
      for (let index = count - 1; index >= 0; index -= 1) {
        outline.lineTo(
          index * STEP,
          base + drop[index] + hang[index] * Math.min(1, height[index] / 5),
        );
      }
      outline.closePath();
      pen.fillStyle = colours.fill;
      pen.fill(outline);
      const shade = pen.createLinearGradient(0, base - depth * 0.7, 0, base + 4);
      shade.addColorStop(0, `${colours.shade}00`);
      shade.addColorStop(1, colours.shade);
      pen.fillStyle = shade;
      pen.fill(outline);
      pen.fillStyle = grain(pen, colours.grain, ratio);
      pen.fill(outline);
      if (colours.rim) {
        pen.strokeStyle = colours.rim;
        pen.lineWidth = 1;
        pen.stroke(surface);
      }
    },
  };
}

/** Pieces of paper or petals, one on another. */
export function litter({ width, radius, clear, colours }) {
  const STEP = 3;
  const MOST = 3;
  const inset = Math.min(radius * 0.6, width / 4);
  const count = Math.max(1, Math.floor((width - inset * 2) / STEP));
  const stacks = Array.from({ length: count }, () =>
    Math.random() < 0.18 ? [(Math.random() * 12) | 0] : [],
  );
  const at = (x) => Math.floor((x - inset) / STEP);
  const closed = (index) => index < 0 || index >= count || !clear(inset + index * STEP);
  stacks.forEach((stack, index) => closed(index) && stack.splice(0));
  return {
    base: MOST * STEP,
    tall: MOST * STEP + 1,
    top: (x) => (stacks[at(x)]?.length ?? 0) * STEP,
    land(x, tint) {
      let index = at(x);
      for (const next of [index - 1, index + 1]) {
        if (!closed(next) && stacks[next].length < (stacks[index]?.length ?? 0)) index = next;
      }
      if (closed(index) || stacks[index].length >= MOST) return false;
      stacks[index].push(tint);
      return true;
    },
    push(from, to) {
      const bits = [];
      for (
        let index = at(Math.min(from, to) - 11);
        index <= at(Math.max(from, to) + 11);
        index += 1
      ) {
        stacks[index]
          ?.splice(0)
          .forEach((tint, level) => bits.push({ x: inset + index * STEP, y: level * STEP, tint }));
      }
      return bits;
    },
    paint(pen, tone) {
      stacks.forEach((stack, index) =>
        stack.forEach((tint, level) => {
          pen.fillStyle = colours[tone][tint % colours[tone].length];
          pen.fillRect(inset + index * STEP, (MOST - 1 - level) * STEP, STEP, STEP);
        }),
      );
    },
  };
}
