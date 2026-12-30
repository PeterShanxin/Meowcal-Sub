// A small pencil: turns control points into rough-edged vector strokes.

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 1D noise in [-1, 1]. */
function noise(rng, spacing) {
  const values = [];
  const at = (i) => (values[i] ??= rng() * 2 - 1);
  return (x) => {
    const p = x / spacing;
    const i = Math.floor(p);
    for (let k = values.length; k <= i + 1; k++) at(k);
    const f = p - i;
    const s = f * f * (3 - 2 * f);
    return at(i) * (1 - s) + at(i + 1) * s;
  };
}

/** Centripetal Catmull-Rom through points; a third element of 1 marks a corner. */
export function curve(points, step = 2, closed = false) {
  const runs = [];
  let pts = points.map((p) => p.slice());
  if (closed) pts.push(pts[0].slice());
  const corners = pts.some((p) => p[2]);
  if (closed && !corners) runs.push({ pts, loop: true });
  else {
    let run = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      run.push(pts[i]);
      if (pts[i][2] && i < pts.length - 1) {
        runs.push({ pts: run });
        run = [pts[i]];
      }
    }
    runs.push({ pts: run });
  }
  const out = [];
  for (const { pts: r, loop } of runs) {
    if (r.length < 2) continue;
    const before = loop ? r[r.length - 2] : [2 * r[0][0] - r[1][0], 2 * r[0][1] - r[1][1]];
    const n = r.length;
    const after = loop ? r[1] : [2 * r[n - 1][0] - r[n - 2][0], 2 * r[n - 1][1] - r[n - 2][1]];
    const e = [before, ...r, after];
    for (let i = 1; i < e.length - 2; i++) {
      const [p0, p1, p2, p3] = [e[i - 1], e[i], e[i + 1], e[i + 2]];
      const d = (a, b) => Math.max(1e-3, Math.hypot(a[0] - b[0], a[1] - b[1]) ** 0.5);
      const t1 = d(p0, p1),
        t2 = t1 + d(p1, p2),
        t3 = t2 + d(p2, p3);
      const len = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
      const k = Math.max(1, Math.round(len / step));
      for (let j = 0; j < k; j++) {
        const t = t1 + ((t2 - t1) * j) / k;
        const mix = (a, b, ta, tb) =>
          [0, 1].map((q) => (a[q] * (tb - t) + b[q] * (t - ta)) / (tb - ta));
        const a1 = mix(p0, p1, 0, t1),
          a2 = mix(p1, p2, t1, t2),
          a3 = mix(p2, p3, t2, t3);
        const b1 = mix(a1, a2, 0, t2),
          b2 = mix(a2, a3, t1, t3);
        out.push(mix(b1, b2, t1, t2));
      }
    }
    out.push(r[n - 1].slice(0, 2));
  }
  return out.filter((p, i) => !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.05);
}

export const arc = (cx, cy, rx, ry, from = 0, to = 360, rot = 0, n = 0) => {
  const count = n || Math.max(4, Math.round(Math.abs(to - from) / 24));
  const c = Math.cos((rot * Math.PI) / 180),
    s = Math.sin((rot * Math.PI) / 180);
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / count) * Math.PI) / 180;
    const x = rx * Math.cos(a),
      y = ry * Math.sin(a);
    return [cx + x * c - y * s, cy + x * s + y * c];
  });
};
export const oval = (cx, cy, rx, ry, rot = 0) => arc(cx, cy, rx, ry, 0, 360, rot).slice(0, -1);

const signed = (p) =>
  p.reduce((t, a, i) => t + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0);
const f = (v) => String(Math.round(v * 10) / 10);
function polygon(points) {
  let d = "";
  let x = 0,
    y = 0;
  points.forEach((p, i) => {
    const px = Math.round(p[0] * 10) / 10,
      py = Math.round(p[1] * 10) / 10;
    if (!i) d += `M${f(px)} ${f(py)}l`;
    else {
      const dx = f(px - x),
        dy = f(py - y);
      if (dx === "0" && dy === "0") return;
      d += (i > 1 && dx[0] !== "-" ? " " : "") + dx + (dy[0] === "-" ? "" : " ") + dy;
    }
    x = px;
    y = py;
  });
  return d + "z";
}

export class Sketch {
  constructor(seed, { weight = 1 } = {}) {
    this.rng = random(seed);
    this.weight = weight;
    this.parts = [];
    this.layer = null;
  }
  group(name, draw) {
    const outer = this.parts;
    this.parts = [];
    draw();
    const inner = this.parts;
    this.parts = outer;
    this.parts.push({ group: name, parts: inner });
  }
  // Strokes and shapes wind in opposite directions, so they never share a path.
  add(color, d, shape = false) {
    const last = this.parts.at(-1);
    if (last && last.color === color && last.shape === shape) last.d += d;
    else this.parts.push({ color, d, shape });
  }
  /** One pencil line. `taper` thins each end; `dry` is how much grain shows. */
  line(
    points,
    {
      w = 4.4,
      taper = [0.5, 0.5],
      closed = false,
      color = "ink",
      wobble = 0.7,
      dry = 0.5,
      rough = 0.1,
    } = {},
  ) {
    const width = w * this.weight;
    const c = curve(points, 1.5, closed);
    const rng = this.rng;
    const nx = noise(rng, 26),
      ny = noise(rng, 26),
      nw = noise(rng, 14),
      nl = noise(rng, 1.5),
      nr = noise(rng, 1.5);
    let s = 0;
    const len = [0];
    for (let i = 1; i < c.length; i++)
      len.push((s += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1])));
    const ends = Math.min(16, s * 0.35);
    const left = [],
      right = [],
      mid = [];
    c.forEach((p, i) => {
      const a = c[Math.max(0, i - 1)],
        b = c[Math.min(c.length - 1, i + 1)];
      let tx = b[0] - a[0],
        ty = b[1] - a[1];
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      const at = len[i];
      const blend = closed ? Math.min(1, at / 12, (s - at) / 12) : 1;
      const x = p[0] + nx(at) * wobble * blend,
        y = p[1] + ny(at) * wobble * blend;
      const into = closed ? 1 : taper[0] + (1 - taper[0]) * Math.min(1, at / ends);
      const outof = closed ? 1 : taper[1] + (1 - taper[1]) * Math.min(1, (s - at) / ends);
      const half = (width / 2) * (0.9 + 0.16 * nw(at)) * Math.sqrt(Math.max(0.02, into * outof));
      const hl = half + nl(at) * width * rough,
        hr = half + nr(at) * width * rough;
      left.push([x - ty * hl, y + tx * hl]);
      right.push([x + ty * hr, y - tx * hr]);
      mid.push([x, y, tx, ty, half]);
    });
    if (!closed && c.length > 2) {
      // Rounded, slightly uneven ends.
      const [sx, sy, sa, sb, sh] = mid[0],
        [ex, ey, ea, eb, eh] = mid.at(-1);
      left.unshift([sx - sa * sh * 0.8, sy - sb * sh * 0.8]);
      right.push([ex + ea * eh * 0.8, ey + eb * eh * 0.8]);
    }
    let d;
    if (closed) d = polygon(left) + polygon(right.slice().reverse());
    else d = polygon([...left, ...right.reverse()]);
    // Paper grain: slivers along the line, wound the other way so they cut out.
    if (dry && width > 2.4) {
      for (let at = 5; at < s - 5; at += 1.5 + (rng() * 3.2) / dry) {
        const i = len.findIndex((v) => v >= at);
        if (i < 1) continue;
        const [x, y, tx, ty, half] = mid[i];
        const off = (rng() * 1.8 - 0.9) * half,
          r = 0.18 + rng() * 0.34,
          long = 0.6 + rng() * 2.2;
        const cx = x - ty * off,
          cy = y + tx * off;
        const p = (u, v) => [cx + tx * u - ty * v, cy + ty * u + tx * v];
        d += polygon([p(0, -r), p(long, 0), p(0, r), p(-long, 0)]);
      }
    }
    this.add(color, d);
    return this;
  }
  /** A contour in short overlapping strokes, each leaving the line outward. */
  fur(
    points,
    { w = 3.4, len = 15, lift = 3.4, side = 1, color = "ink", dry = 0.4, closed = false } = {},
  ) {
    const c = curve(points, 2, closed);
    const rng = this.rng;
    let i = 0;
    while (i < c.length - 2) {
      const n = Math.max(3, Math.round((len * (0.75 + rng() * 0.6)) / 2));
      const from = Math.max(0, i - 2),
        to = Math.min(c.length - 1, i + n);
      const seg = c.slice(from, to + 1);
      if (seg.length < 3) break;
      const l = lift * (0.4 + rng() * 0.9);
      const pts = seg.map((p, k) => {
        const a = seg[Math.max(0, k - 1)],
          b = seg[Math.min(seg.length - 1, k + 1)];
        const q = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const u = k / (seg.length - 1);
        const o = (u * u * 1.3 - 0.35) * l * side;
        return [p[0] + ((b[1] - a[1]) / q) * o, p[1] - ((b[0] - a[0]) / q) * o];
      });
      const keep = pts.filter((_, k) => k % 3 === 0 || k === pts.length - 1);
      this.line(keep, {
        w: w * (0.86 + rng() * 0.24),
        taper: [0.55, 0.12],
        color,
        dry,
        wobble: 0.3,
      });
      i += Math.max(2, Math.round(n * 0.72));
    }
    return this;
  }
  /** A filled shape with an uneven edge; `grain` leaves specks of paper. */
  fill(
    points,
    { color = "paper", grain = 0, smooth = true, edge = 0.5, dx = 0, dy = 0, angle = 60 } = {},
  ) {
    const c = smooth ? curve(points, 2, true) : points;
    const rng = this.rng;
    const nx = noise(rng, 7),
      ny = noise(rng, 7);
    let s = 0;
    const pts = c.map((p, i) => {
      if (i) s += Math.hypot(p[0] - c[i - 1][0], p[1] - c[i - 1][1]);
      return [p[0] + dx + nx(s) * edge, p[1] + dy + ny(s) * edge];
    });
    let area = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      area += p[0] * q[1] - q[0] * p[1];
    });
    let d = polygon(pts);
    if (grain) {
      const xs = pts.map((p) => p[0]),
        ys = pts.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const a = (angle * Math.PI) / 180,
        ux = Math.cos(a),
        uy = Math.sin(a);
      const count = Math.round(((x1 - x0) * (y1 - y0) * grain) / 100);
      for (let k = 0; k < count; k++) {
        const x = x0 + rng() * (x1 - x0),
          y = y0 + rng() * (y1 - y0);
        if (
          !inside([x, y], pts) ||
          !inside([x + ux * 5, y + uy * 5], pts) ||
          !inside([x - ux * 5, y - uy * 5], pts)
        )
          continue;
        const long = 1 + rng() * 4.2,
          r = 0.25 + rng() * 0.4;
        const hole = [
          [x - ux * long, y - uy * long],
          [x - uy * r, y + ux * r],
          [x + ux * long, y + uy * long],
          [x + uy * r, y - ux * r],
        ];
        d += polygon(signed(hole) * area > 0 ? hole.reverse() : hole);
      }
    }
    this.add(color, d, true);
    return this;
  }
  /** Parallel pencil strokes inside a shape. */
  hatch(points, { angle = -60, gap = 5, w = 2, color = "ink", smooth = true } = {}) {
    const poly = smooth ? curve(points, 3, true) : points;
    const a = (angle * Math.PI) / 180,
      ux = Math.cos(a),
      uy = Math.sin(a);
    const proj = poly.map(([x, y]) => -uy * x + ux * y);
    for (
      let o = Math.min(...proj) + gap * 0.6;
      o < Math.max(...proj);
      o += gap * (0.75 + this.rng() * 0.5)
    ) {
      const hits = [];
      poly.forEach((p, i) => {
        const q = poly[(i + 1) % poly.length];
        const pa = -uy * p[0] + ux * p[1] - o,
          pb = -uy * q[0] + ux * q[1] - o;
        if (pa * pb < 0) {
          const t = pa / (pa - pb);
          const x = p[0] + (q[0] - p[0]) * t,
            y = p[1] + (q[1] - p[1]) * t;
          hits.push(ux * x + uy * y);
        }
      });
      hits.sort((m, n) => m - n);
      for (let i = 0; i + 1 < hits.length; i += 2) {
        const [s, e] = [hits[i] + 1 + this.rng() * 2, hits[i + 1] - 1 - this.rng() * 2];
        if (e - s < 3) continue;
        const at = (t) => [ux * t - uy * o, uy * t + ux * o];
        this.line([at(s), at((s + e) / 2), at(e)], {
          w,
          taper: [0.6, 0.25],
          color,
          dry: 0,
          wobble: 0.5,
        });
      }
    }
    return this;
  }
  /** Film: two edges and the frames between them, along a centre line. */
  film(points, { width = 14, every = 17, w = 3, open = false } = {}) {
    const c = curve(points, 2);
    const up = [],
      down = [];
    c.forEach((p, i) => {
      const a = c[Math.max(0, i - 1)],
        b = c[Math.min(c.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / l,
        ny = (b[0] - a[0]) / l;
      up.push([p[0] - (nx * width) / 2, p[1] - (ny * width) / 2]);
      down.push([p[0] + (nx * width) / 2, p[1] + (ny * width) / 2]);
    });
    const thin = (l) => l.filter((_, i) => i % 5 === 0 || i === l.length - 1);
    this.fill([...up, ...down.slice().reverse()], { smooth: false, edge: 0 });
    this.line(thin(up), { w, dry: 0.3 }).line(thin(down), { w, dry: 0.3 });
    const step = Math.round(every / 2);
    for (let i = step; i < c.length - 2; i += step)
      this.line([up[i], [(up[i][0] + down[i][0]) / 2, (up[i][1] + down[i][1]) / 2], down[i]], {
        w: w * 0.85,
        taper: [0.9, 0.9],
        dry: 0,
      });
    if (!open) this.line([up[0], down[0]], { w, taper: [0.9, 0.9], dry: 0 });
    this.line([up.at(-1), down.at(-1)], { w, taper: [0.9, 0.9], dry: 0 });
    return this;
  }
  svg(box, sized = false) {
    const paint = (parts) =>
      parts
        .map((p) =>
          p.group
            ? `<g class="art-${p.group}">${paint(p.parts)}</g>`
            : `<path class="art-${p.color}-fill" d="${p.d}"/>`,
        )
        .join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}"${sized ? ` width="${box[2]}" height="${box[3]}"` : ""} fill="${sized ? "#000" : "none"}" aria-hidden="true" focusable="false">${paint(this.parts)}</svg>`;
  }
}

export function inside([x, y], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
