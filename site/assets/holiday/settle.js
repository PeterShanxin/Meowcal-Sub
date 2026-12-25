// What lies on the top edge of an element: a bank of snow, or a scatter of confetti and
// petals. Both answer the same calls, in CSS pixels along the edge:
//   top(x)              how far above the edge the surface is
//   land(x, tint)       something falls on it; false when it is full there
//   push(from, to, …)   a pointer passes over it; returns the bits that fly off
//   step(seconds)       time passes; true while it is still changing
//   rest()              settles it at once, for a still picture
//   paint(pen, tone)    draws it; the edge is at y = base

const between = (low, high) => low + Math.random() * (high - low);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const SNOW = {
  light: { fill: "#FFFFFF", shade: "#DFE6F3", grain: "#8E9DBF", rim: "#B4C0DB" },
  dark: { fill: "#F0F0EE", shade: "#D3D6DC", grain: "#8F949F", rim: null },
};

// One tile of grain per colour and resolution, shared by every bank on the page.
const tiles = new Map();
/** Has the grain drawn afresh, after the browser has wiped its canvases. */
export const refreshGrain = () => tiles.clear();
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

/**
 * Snow with some depth to it. A pointer shovels it along; what it leaves too steep slides
 * down until it lies as loose snow does, and what is gone gathers again.
 */
export function bank({ width, radius, depth, clear, room }) {
  const STEP = 2;
  const THIN = 1.2; // What a shovel leaves behind.
  const REST = 0.45; // The slope at which loose snow stops sliding.
  const BLADE = 9; // Half the width of a shovel, whose edges are soft.
  const TICK = 1 / 240;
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
  // Snow never slides below the shape it lies in when nobody has touched it.
  const steep = full.map((deep, index) =>
    Math.max(REST, Math.abs(deep - (full[index + 1] ?? deep)) / STEP + 0.12),
  );
  // It does not gather evenly.
  const pace = full.map((_, index) => 0.75 + 0.35 * Math.sin((index * STEP) / 17 + seed * 5));
  const loose = new Float32Array(count); // How lately each spot was stirred, from 1 to 0.
  const most = Math.max(depth, Math.min(depth * 1.9, room)); // Nothing is heaped higher than this.
  const base = most + 4;
  let sliding = false;
  let uneven = false;
  let quiet = 0; // Seconds since the last shovel.
  let left = 0;

  function heap(x, amount, spread) {
    let share = 0;
    const weights = [];
    for (let index = at(x - spread * 2.4); index <= at(x + spread * 2.4); index += 1) {
      if (full[index] === 0) continue;
      const weight = Math.exp(-(((index * STEP - x) / spread) ** 2));
      weights.push([index, weight]);
      share += weight;
    }
    for (const [index, weight] of weights) {
      height[index] = Math.min(most, height[index] + (amount * weight) / share);
      loose[index] = 1;
    }
    sliding = uneven = true;
  }

  // Snow that is steeper than it can lie runs downhill, and stirred snow rounds off.
  function slide() {
    let moved = 0;
    for (let index = 0; index < count - 1; index += 1) {
      if (full[index] === 0 || full[index + 1] === 0) continue;
      const stirred = Math.max(loose[index], loose[index + 1]);
      const slope = (height[index] - height[index + 1]) / STEP;
      const over = Math.max(0, Math.abs(slope) - steep[index]);
      // Snow at rest holds a little steeper than snow on the move.
      if (stirred < 0.02 && over < 0.2) continue;
      const down = Math.sign(slope);
      let flow = (down * over * 190 + slope * 46 * stirred) * (TICK / STEP);
      flow = clamp(flow, -height[index + 1] / 2, height[index] / 2);
      height[index] -= flow;
      height[index + 1] += flow;
      if (over > 0.05) {
        // A slide stirs what it runs over, and takes away the footing of what is above it.
        const stir = Math.min(1, over * 1.5);
        if (loose[index] < stir) loose[index] = stir;
        if (loose[index + 1] < stir) loose[index + 1] = stir;
        moved += Math.abs(flow);
      }
    }
    return moved;
  }

  return {
    base,
    tall: base + 6 + radius,
    top: (x) => height[at(x)] - drop[at(x)],
    land(x, tint, amount = 5) {
      const index = at(x);
      if (height[index] >= full[index]) return false;
      heap(x, amount, 8);
      return true;
    },
    /** A shovel goes from one point to another, `lift` above the edge, at `speed` a second. */
    push(from, to, lift, speed) {
      const bits = [];
      const way = Math.sign(speed);
      const floor = Math.max(THIN, lift - 7);
      const [low, high] = from < to ? [from, to] : [to, from];
      const soft = BLADE + 9;
      let lifted = 0;
      for (let index = at(low - soft); index <= at(high + soft); index += 1) {
        const x = index * STEP;
        const away = Math.max(low - x, x - high, 0);
        const grip = clamp((soft - away) / (soft - BLADE), 0, 1);
        const taken = Math.max(0, height[index] - floor) * grip * grip * (3 - 2 * grip);
        if (taken < 0.05) continue;
        height[index] -= taken;
        loose[index] = 1;
        lifted += taken;
      }
      if (lifted < 0.5) return bits;
      quiet = 0;
      sliding = uneven = true;
      const fast = Math.min(1, Math.abs(speed) / 1500);
      const ahead = to + way * (BLADE + 15);
      const kept = lifted * (0.86 - 0.4 * fast);
      const spill = ahead < 4 || ahead > width - 4 || full[at(ahead)] === 0;
      const high0 = height[at(ahead)];
      if (!way) {
        heap(to - BLADE - 11, kept / 2, 12);
        heap(to + BLADE + 11, kept / 2, 12);
      } else if (!spill) heap(ahead, kept * clamp((most - high0) / 8, 0, 1), 16);
      // The rest is thrown: a spray off the blade, and all of it at the end of the edge.
      const thrown = Math.min(26, (spill ? kept * 0.09 : lifted * (0.02 + 0.03 * fast)) + 1);
      for (let bit = 0; bit < thrown; bit += 1) {
        const push = Math.abs(speed) * between(0.12, 0.5);
        bits.push({
          x: clamp(to + way * between(0, BLADE + 8), 0, width),
          y: between(0.2, 1) * Math.max(6, high0),
          vx: way * push + between(-46, 46),
          vy: -between(20, 90) - Math.min(190, Math.abs(speed) * between(0.04, 0.2)),
          size: between(0.7, 1) ** 3 * 5.5,
          tint: 0,
        });
      }
      return bits;
    },
    /** Lets time pass; true while the snow is still changing. */
    step(seconds) {
      if (!uneven) return false;
      quiet += seconds;
      left = Math.min(left + seconds, 0.05);
      while (left >= TICK) {
        left -= TICK;
        if (sliding && slide() < 0.002 && quiet > 1.5) sliding = false;
      }
      const calm = Math.exp(-seconds / 0.9);
      const gather = clamp((quiet - 1.2) / 3, 0, 1) * seconds;
      uneven = sliding;
      for (let index = 0; index < count; index += 1) {
        loose[index] *= calm;
        const lack = full[index] * 0.9 - height[index];
        if (lack > 0.05) height[index] += Math.min(lack, gather * pace[index] * depth * 0.045);
        else if (height[index] > full[index] + 0.05)
          height[index] -= (height[index] - full[index]) * gather * 0.12;
        else continue;
        uneven = true;
      }
      return true;
    },
    /** For a still picture: the snow as it lies once it has stopped sliding. */
    rest() {
      for (let tick = 0; tick < 480; tick += 1) if (slide() < 0.002) break;
      loose.fill(0);
      sliding = false;
    },
    paint(pen, tone, ratio) {
      const colours = SNOW[tone];
      const outline = new Path2D();
      const surface = new Path2D();
      const top = (index) => base + drop[index] - height[index];
      for (const path of [outline, surface]) {
        path.moveTo(0, top(0));
        for (let index = 1; index < count - 1; index += 1) {
          const middle = (top(index) + top(index + 1)) / 2;
          path.quadraticCurveTo(index * STEP, top(index), (index + 0.5) * STEP, middle);
        }
        path.lineTo((count - 1) * STEP, top(count - 1));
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
    step: () => false,
    rest() {},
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
