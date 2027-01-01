// The Sketch theme's icons: the pencil of the drawings on a 24px grid, with its pressure and
// overlapping ends but without the paper grain, which blurs at the size of a button.
import { curve, random } from "./pencil.mjs";

const smooth = (rng, spacing) => {
  const values = Array.from({ length: 64 }, () => rng() * 2 - 1);
  return (x) => {
    const i = Math.floor(x / spacing),
      f = x / spacing - i,
      s = f * f * (3 - 2 * f);
    return values[i % 64] * (1 - s) + values[(i + 1) % 64] * s;
  };
};
const n = (v) => String(Math.round(v * 20) / 20).replace(/^(-?)0\./, "$1.");
const pair = (x, y) => {
  const b = n(y);
  return n(x) + (b[0] === "-" ? "" : " ") + b;
};

/** One stroke as an outline that swells and thins. */
export function stroke(rng, points, { w = 2.05, ends = [0.92, 0.74], wobble = 0.3 } = {}) {
  const c = curve(points, 0.4);
  const len = [0];
  for (let i = 1; i < c.length; i++)
    len.push(len[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]));
  const s = len.at(-1);
  const [nx, ny, nw] = [smooth(rng, 4.5), smooth(rng, 4.5), smooth(rng, 3)];
  const fade = Math.min(1.8, s * 0.3);
  const at = (d) => {
    let i = len.findIndex((v) => v >= d - 1e-6);
    i = i < 0 ? len.length - 1 : Math.max(1, i);
    const a = c[Math.max(0, i - 2)],
      b = c[Math.min(c.length - 1, i + 1)];
    const t = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const f = (d - len[i - 1]) / (len[i] - len[i - 1] || 1);
    const ease = (e, x) => e + (1 - e) * Math.sin((Math.min(1, x / fade) * Math.PI) / 2);
    const half = (w / 2) * (1 + 0.13 * nw(d)) * ease(ends[0], d) * ease(ends[1], s - d);
    return {
      x: c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f + nx(d) * wobble,
      y: c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f + ny(d) * wobble,
      tx: (b[0] - a[0]) / t,
      ty: (b[1] - a[1]) / t,
      half,
    };
  };
  const steps = Math.max(2, Math.round(s / 1.5));
  const samples = Array.from({ length: steps + 1 }, (_, i) => at((s * i) / steps));
  const left = samples.map((p) => [p.x - p.ty * p.half, p.y + p.tx * p.half]);
  const right = samples.map((p) => [p.x + p.ty * p.half, p.y - p.tx * p.half]).reverse();
  // Two corners a little past the end keep it blunt, like lead on paper.
  const cap = (p, k) =>
    [1, -1].map((e) => [
      p.x + p.half * (p.tx * k - p.ty * 0.72 * e * k),
      p.y + p.half * (p.ty * k + p.tx * 0.72 * e * k),
    ]);
  const loop = [...cap(samples[0], -1), ...left, ...cap(samples.at(-1), 1), ...right];
  // Quadratic curves through the midpoints.
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const first = mid(loop.at(-1), loop[0]);
  let d = `M${pair(...first)}`;
  loop.forEach((p, i) => {
    const m = mid(p, loop[(i + 1) % loop.length]);
    d += `Q${pair(...p)} ${pair(...m)}`;
  });
  return d + "z";
}

const ring = (cx, cy, r, from, to, count = 9, squash = 1) =>
  Array.from({ length: count + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / count) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * squash * Math.sin(a)];
  });
const cog = (teeth, out, inn, cx, cy, turn = 0) =>
  Array.from({ length: teeth * 4 + 1 }, (_, i) => {
    const k = i % 4,
      t = Math.floor(i / 4);
    const a = ((t + [-0.19, 0.19, 0.33, 0.67][k]) * 2 * Math.PI) / teeth + turn;
    const r = k < 2 ? out : inn;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

const thin = { w: 1.8 };
/** name: [strokes, tint], where the tint is a shape slightly off its outline. */
export const icons = {
  home: [
    [
      [
        [2.5, 12.2],
        [7.2, 7.9],
        [12.3, 3.5, 1],
        [16.7, 7.5],
        [21.6, 11.4],
      ],
      [
        [5.7, 10.4],
        [5.3, 15],
        [5.6, 20, 1],
        [12, 20.4],
        [18.6, 19.8, 1],
        [18.9, 15],
        [18.4, 10.6],
      ],
      [
        [9.8, 19.8],
        [9.7, 16.5],
        [10, 14.2, 1],
        [12.1, 13.9],
        [14.1, 14.2, 1],
        [14.3, 19.7],
      ],
    ],
    [
      [7, 10.4],
      [12.6, 5.6],
      [19.9, 11.6],
      [19.9, 21],
      [7.2, 21.2],
    ],
  ],
  subtitles: [
    [
      [
        [4.4, 5.5],
        [12, 4.9],
        [19, 5.2],
        [21, 6.9],
        [21.3, 12],
        [20.9, 17.2],
        [19, 19],
        [12, 19.3],
        [5, 19],
        [3, 17.3],
        [2.7, 12],
        [3.1, 6.9],
        [6, 4.9],
      ],
      // What is said, and what it means, as in the birds' balloons.
      [
        [
          [6.5, 11.5],
          [8.9, 8.7],
          [11.6, 11.4],
          [14.4, 8.7],
          [17.4, 11.2],
        ],
        { w: 1.75 },
      ],
      [
        [
          [6.6, 15.3],
          [12, 14.9],
          [17.2, 15.1],
        ],
        { w: 1.85 },
      ],
    ],
    [
      [5, 7],
      [22, 6.8],
      [22.4, 20.2],
      [5, 20.6],
    ],
  ],
  gear: [
    [cog(8, 10.5, 7.7, 12, 12, 0.08), ring(12.1, 12, 3, -60, 315, 9)],
    ring(13.2, 13.1, 7.7, 0, 360, 12).slice(0, -1),
  ],
  feedback: [
    [
      [
        [8.3, 17.2],
        [5.3, 17.3],
        [3.2, 16],
        [2.8, 11],
        [3.2, 6.3],
        [5.2, 4.7],
        [12, 4.2],
        [18.8, 4.6],
        [20.9, 6.2],
        [21.3, 11],
        [20.8, 15.7],
        [18.6, 17.1],
        [11.9, 17.4, 1],
        [9.6, 19.3],
        [7.4, 21, 1],
        [8, 19],
        [8.4, 16.8],
      ],
      [
        [7.2, 9.2],
        [12, 8.8],
        [16.9, 9],
      ],
      [
        [7.3, 13.1],
        [12.7, 12.7],
      ],
    ],
    [
      [5, 6.3],
      [22.2, 6.1],
      [22.3, 18.6],
      [5, 18.9],
    ],
  ],
  close: [
    [
      [
        [5.9, 5.6],
        [11.6, 11.7],
        [18.3, 18.5],
      ],
      [
        [18.4, 5.9],
        [12.3, 11.8],
        [5.7, 18.4],
      ],
    ],
  ],
  area: [
    [
      [
        [3.1, 10.2],
        [3.1, 7.3],
        [4, 6.3],
        [6.9, 6],
      ],
      [
        [9.9, 5.9],
        [14.2, 5.7],
      ],
      [
        [17.2, 5.9],
        [20, 6.2],
        [20.9, 7.2],
        [21, 10],
      ],
      [
        [21, 13.6],
        [20.8, 16.7],
        [19.8, 17.8],
        [17, 18],
      ],
      [
        [14.1, 18.1],
        [9.8, 18.3],
      ],
      [
        [6.9, 18.1],
        [4, 17.9],
        [3.2, 16.9],
        [3, 13.9],
      ],
    ],
    [
      [4.8, 7.8],
      [22, 7.6],
      [22.2, 19.3],
      [4.8, 19.6],
    ],
  ],
  history: [
    [
      [
        [3.9, 13.6],
        [5.3, 17.6],
        [9, 20.3],
        [13.6, 20.4],
        [17.9, 18.1],
        [20.4, 13.9],
        [20.2, 9.3],
        [17.6, 5.5],
        [13.5, 3.6],
        [9, 4.1],
        [5.9, 6.3],
        [4.1, 8.7],
      ],
      [
        [3.7, 3.9],
        [3.6, 6.4],
        [3.9, 8.9, 1],
        [6.2, 9],
        [8.8, 8.7],
      ],
      [
        [12.3, 7.7],
        [12.2, 12.5, 1],
        [15.7, 14.5],
      ],
    ],
    ring(13.2, 13.1, 7.9, 0, 360, 12).slice(0, -1),
  ],
  swap: [
    [
      [
        [3.6, 8.3],
        [11, 7.8],
        [20, 8],
      ],
      [
        [14.9, 2.9],
        [17.9, 5.4],
        [20.3, 8, 1],
        [17.9, 10.5],
        [15.1, 13],
      ],
    ],
    null,
    [
      [
        [19.2, 17.3],
        [13, 16.9],
        [6.6, 17.1],
      ],
      [
        [10, 13.9],
        [8.1, 15.5],
        [6.5, 17.1, 1],
        [8.2, 18.8],
        [10.2, 20.3],
      ],
    ],
  ],
  "chevron-down": [
    [
      [
        [5.7, 9.2],
        [8.7, 12.5],
        [12.1, 15.6, 1],
        [15.2, 12.4],
        [18.4, 9],
      ],
    ],
  ],
  "chevron-right": [
    [
      [
        [9.2, 5.7],
        [12.4, 8.6],
        [15.6, 12.1, 1],
        [12.5, 15.3],
        [9, 18.4],
      ],
    ],
  ],
  clock: [
    [
      ring(12, 12, 8.9, -75, 300, 13, 0.98),
      [
        [12.1, 6.9],
        [12, 12.3, 1],
        [15.6, 14.4],
      ],
    ],
    ring(13.2, 13.2, 8, 0, 360, 12).slice(0, -1),
  ],
  paperclip: [
    [
      [
        [20.2, 10.9],
        [15.6, 15.7],
        [11.4, 19.7],
        [8, 20.9],
        [4.4, 19.2],
        [3.1, 15.9],
        [4.5, 12.5],
        [9, 7.9],
        [12.9, 4],
        [15.5, 2.9],
        [17.9, 4],
        [18.7, 6.5],
        [17.6, 8.8],
        [13, 13.5],
        [9.2, 17],
        [7.4, 17.3],
        [6.3, 16],
        [6.8, 14.4],
        [10.4, 10.7],
        [14.2, 7.1],
      ],
    ],
  ],
  heading: [
    [
      [
        [5.1, 4.8],
        [4.9, 12],
        [5.1, 19.3],
      ],
      [
        [19, 4.7],
        [18.8, 12],
        [19.1, 19.2],
      ],
      [
        [5.2, 12.2],
        [12, 11.8],
        [18.8, 11.9],
      ],
    ],
  ],
  bold: [
    [
      [
        [7.2, 4.9],
        [7, 12],
        [7.2, 19.2],
      ],
      [
        [6.2, 5],
        [12.4, 4.7],
        [15.8, 6.1],
        [16.2, 9],
        [14.2, 11.4],
        [7.3, 11.9],
      ],
      [
        [13.4, 11.6],
        [17.2, 13.2],
        [17.7, 16.2],
        [15.2, 18.8],
        [10.8, 19.3],
        [6.1, 19.1],
      ],
    ].map((s) => [s, { w: 2.1 }]),
  ],
  italic: [
    [
      [
        [10.4, 5],
        [14.8, 4.7],
        [19.2, 4.9],
      ],
      [
        [4.9, 19.2],
        [9.2, 18.9],
        [13.4, 19.1],
      ],
      [
        [15, 5],
        [12.2, 12],
        [9, 18.9],
      ],
    ],
  ],
  quote: [
    [
      [
        [4.9, 4.8],
        [4.7, 12],
        [5, 19.3],
      ],
      [
        [9.8, 8],
        [15, 7.7],
        [20.2, 7.9],
      ],
      [
        [9.9, 12.1],
        [13.4, 11.8],
        [17, 12],
      ],
      [
        [9.8, 16.2],
        [14.4, 15.9],
        [19, 16],
      ],
    ],
  ],
  code: [
    [
      [
        [8.3, 6.7],
        [5.3, 9.4],
        [2.9, 12.1, 1],
        [5.5, 14.8],
        [8.2, 17.3],
      ],
      [
        [15.8, 6.8],
        [18.7, 9.3],
        [21.2, 12, 1],
        [18.6, 14.8],
        [15.9, 17.4],
      ],
    ],
  ],
  link: [
    [
      [
        [9.8, 14.2],
        [14.2, 9.8],
      ],
      [
        [8.2, 9.8],
        [5, 13],
        [3.5, 16],
        [4.6, 19.2],
        [7.8, 20.5],
        [11, 19],
        [14.2, 15.9],
      ],
      [
        [9.9, 8.3],
        [13, 5.1],
        [16, 3.5],
        [19.3, 4.7],
        [20.5, 7.9],
        [19, 11],
        [15.8, 14.1],
      ],
    ],
  ],
  "list-bulleted": [
    [
      [
        [3.7, 6.1],
        [5.3, 5.9],
      ],
      [
        [3.8, 12.1],
        [5.4, 11.9],
      ],
      [
        [3.7, 18.1],
        [5.3, 17.9],
      ],
      [
        [9, 6.1],
        [14.5, 5.8],
        [20.2, 6],
      ],
      [
        [8.9, 12.1],
        [14.5, 11.8],
        [20, 12],
      ],
      [
        [9.1, 18.1],
        [14.5, 17.8],
        [20.1, 18],
      ],
    ].map((s, i) => (i < 3 ? [s, { w: 2.3, ends: [0.85, 0.8] }] : [s, {}])),
  ],
  "list-numbered": [
    [
      [
        [3.3, 5.3],
        [5.2, 4, 1],
        [5.1, 10],
      ],
      [
        [3, 14.7],
        [4.7, 13.5],
        [6.7, 14.3],
        [6.3, 16.4],
        [3.1, 20.1, 1],
        [7.2, 19.9],
      ],
      [
        [10.8, 7.2],
        [15.5, 6.9],
        [20.2, 7],
      ],
      [
        [10.9, 17.2],
        [15.5, 16.8],
        [20.1, 17],
      ],
    ],
  ],
  "list-task": [
    [
      [
        [3, 6.1],
        [4.8, 8.1, 1],
        [6.7, 5.6],
        [8.9, 3.3],
      ],
      [
        [12.1, 6.1],
        [16, 5.8],
        [20.9, 6],
      ],
      [
        [3.4, 14.1],
        [6, 13.9],
        [8.6, 14.1, 1],
        [8.5, 19.2, 1],
        [3.5, 19.3, 1],
        [3.3, 13.6],
      ],
      [
        [12, 16.7],
        [16.4, 16.3],
        [20.8, 16.5],
      ],
    ],
  ],
  info: [
    [
      ring(12, 12, 8.9, -75, 300, 13, 0.98),
      [
        [12, 11],
        [11.9, 16.7],
      ],
      [
        [12, 7.4],
        [12.05, 8.1],
      ],
    ].map((s, i) => [s, i === 2 ? { w: 2.3, ends: [0.9, 0.9] } : {}]),
    ring(13.2, 13.2, 8, 0, 360, 12).slice(0, -1),
  ],
};

/** Cuts the corners of a shape, so its curve turns them like a brush. */
const soft = (shape) =>
  shape.flatMap((p, i) => {
    const a = shape.at(i - 1),
      b = shape[(i + 1) % shape.length];
    const to = (q) => {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return [p[0] + ((q[0] - p[0]) * 2.6) / l, p[1] + ((q[1] - p[1]) * 2.6) / l];
    };
    return [
      to(a),
      [
        p[0] + (to(a)[0] + to(b)[0] - 2 * p[0]) * 0.17,
        p[1] + (to(a)[1] + to(b)[1] - 2 * p[1]) * 0.17,
      ],
      to(b),
    ];
  });

export function draw(name, options = {}) {
  const [strokes, tint, back] = icons[name];
  const rng = random([...name].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7));
  const one = (s, more = {}) =>
    Array.isArray(s[0][0]) && Array.isArray(s[1]) === false
      ? stroke(rng, s[0], { ...options, ...more, ...s[1] })
      : stroke(rng, s, { ...options, ...more });
  const path = (list, more) => list.map((s) => one(s, more)).join("");
  let wash = "";
  if (tint) {
    const c = curve(tint.length > 6 ? tint : soft(tint), 2, true);
    wash = "M" + c.map((p) => pair(...p)).join("L") + "z";
  }
  return { ink: path(strokes), back: back && path(back, thin), tint: wash };
}
