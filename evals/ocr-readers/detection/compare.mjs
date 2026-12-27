import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function edits(reference, text) {
  const target = Array.from(text.normalize());
  let row = Array.from({ length: target.length + 1 }, (_, index) => index);
  for (const char of reference.normalize()) {
    const next = [row[0] + 1];
    target.forEach((other, i) => {
      next.push(Math.min(next[i] + 1, row[i + 1] + 1, row[i] + Number(char !== other)));
    });
    row = next;
  }
  return row.at(-1);
}

function load(path) {
  const rows = readFileSync(path, "utf8").trim().split(/\r?\n/).map(JSON.parse);
  const expected = [];
  for (const tag of ["en", "zh", "ja"]) {
    for (const [group, count] of [["warmup", 1], ["ordinary", 80], ["changing", 128], ["outside", 24]]) {
      for (let tick = 0; tick < count; tick++) expected.push([tag, group, tick]);
    }
  }
  assert.deepEqual(rows.map(({ tag, group, tick }) => [tag, group, tick]), expected);
  return rows.filter((row) => row.group !== "warmup");
}

function stats(rows) {
  const cpu = rows.map((r) => r.cpuMs).sort((a, b) => a - b);
  return {
    reads: rows.length,
    cpuMs: cpu.reduce((sum, value) => sum + value, 0) / rows.length,
    p95CpuMs: cpu[Math.ceil(cpu.length * 0.95) - 1],
    edits: rows.reduce((n, r) => n + edits(r.truth.join("\n"), r.text), 0),
    exact: rows.filter((r) => r.text === r.truth.join("\n")).length,
  };
}

// Report a missing line separately from punctuation, spacing and other edits.
// Check each visible line on every read, including one-frame appearances.
function present(row, line) {
  return row.text.split("\n").some((s) => edits(line, s) < Array.from(line).length / 2);
}

const [, , before, after] = process.argv;
const baseline = load(before);
const candidate = load(after);
const report = {};
for (const group of ["ordinary", "changing", "outside"]) {
  const a = baseline.filter((r) => r.group === group);
  const b = candidate.filter((r) => r.group === group);
  const lost = [];
  const changed = [];
  for (const [i, row] of a.entries()) {
    assert.equal(b[i].sha256, row.sha256);
    assert.deepEqual(b[i].truth, row.truth);
    const id = row.tag + "-" + row.tick;
    for (const line of row.truth) {
      if (present(row, line) && !present(b[i], line)) lost.push([id, line]);
    }
    if (row.text !== b[i].text) changed.push([id, row.text, b[i].text]);
  }
  const base = stats(a);
  const result = stats(b);
  assert(base.cpuMs > 0 && result.cpuMs > 0);
  const ratio = result.cpuMs / base.cpuMs;
  const pass = !lost.length && result.edits <= base.edits &&
    (group === "outside" || ratio <= (group === "ordinary" ? 0.7 : 1.05));
  report[group] = { base, result, cpuChangePercent: 100 * (ratio - 1), lost, changed, pass };
  if (!pass) process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 2));
