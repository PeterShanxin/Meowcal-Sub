import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validate,
  rows,
  flags,
  setHash,
  overlap,
  readRun,
  report,
  compare,
  interval,
} from "./score.mjs";
import { blind, tally } from "./judge.mjs";

const answer = (id, output) => ({ id, output, setHash });
const run = (output) => readRun([answer("en01", output)], true);

test("the set has 180 validated lines", () => {
  assert.equal(validate().length, 180);
  assert.match(setHash, /^[a-f0-9]{64}$/);
});
test("reject duplicate IDs, repeated text, changed counts and failing references", () => {
  const data = readFileSync(new URL("dialogue.tsv", import.meta.url), "utf8");
  assert.throws(() => validate(data.replace("en02", "en01")), /duplicate id/);
  assert.throws(() => validate(data.replace(rows[1].source, rows[0].source)), /duplicate source/);
  assert.throws(() => validate(data.replace("everyday", "sign")), /count/);
  assert.throws(() => validate(data.replace("米娜，", "小妹，")), /reference/);
});
test("flag script, copied source and explanations", () => {
  assert.deepEqual(flags(rows[0], "你往旁边挪挪？"), []);
  assert.deepEqual(flags(rows[0], "你往旁邊挪挪？"), ["traditional"]);
  assert.deepEqual(flags(rows[0], "译文：挪一下"), ["explanation"]);
  assert.deepEqual(flags(rows[0], "Move"), ["source", "script"]);
  assert.deepEqual(flags(rows[60], "鞋子を"), ["source", "script"]);
  assert.deepEqual(flags(rows[120], "袜子야"), ["source", "script"]);
  assert.deepEqual(flags(rows[0], "Привет"), ["script"]);
});
test("check required groups, forbidden words and length", () => {
  assert.deepEqual(flags(rows[17], "船六点一刻开。"), []);
  assert.deepEqual(flags(rows[17], "六点开。"), ["require"]);
  assert.deepEqual(flags(rows[17], "渡轮六点十五分开。"), []);
  assert.deepEqual(flags(rows[76], "每人1,200日元。"), []);
  assert.deepEqual(flags(rows[76], "每人120日元。"), ["require"]);
  assert.deepEqual(flags(rows[8], "你躲过了子弹"), ["forbid"]);
  assert.deepEqual(flags(rows[0], "啊".repeat(24)), []);
  assert.deepEqual(flags(rows[0], "啊".repeat(25)), ["length"]);
});
test("overlap counts repetitions once per occurrence and accepts alternate wording", () => {
  assert.equal(overlap(" 你好 ", "你好"), 100);
  assert.equal(overlap("好好", "好"), (100 * 5) / 6);
  assert.equal(overlap("好", "好好"), (100 * 5) / 9);
  assert.equal(overlap("", "好"), 0);
  assert.equal(run("能往旁边挪一点吗？")[0].chrf, 100);
});
test("missing and blank answers count separately with zero overlap", () => {
  const result = report(
    readRun([{ id: "en01", output: " ", latencyMs: 15, metadata: { model: "test" } }]),
  );
  assert.deepEqual(result.summary.all.counts, { empty: 1, missing: 179 });
  assert.equal(result.summary.all.chrf, 0);
  assert.equal(result.summary.en.n, 60);
  assert.equal(result.summary["ko/subject"].n, 5);
  assert.equal(result.summary.all.latencyMs.p95, 15);
});
test("reject unknown IDs, duplicate answers, invalid latency and wrong versions", () => {
  const item = answer("en01", "挪一下");
  assert.throws(() => readRun([item, item]), /duplicate/);
  assert.throws(() => readRun([answer("en99", "好")]), /Invalid/);
  assert.throws(() => readRun([{ ...item, latencyMs: -1 }]), /latency/);
  assert.throws(() => readRun([{ ...item, setHash: "old" }], true), /setHash/);
  assert.throws(() => readRun([{ id: "en01", output: "好" }], true), /setHash/);
  assert.throws(() => readRun([], true), /setHash/);
});
test("paired change is reproducible and a lone change is inconclusive", () => {
  const a = run(""),
    b = run("你往旁边挪挪？");
  const result = compare(a, b);
  assert.deepEqual(result.changed, ["en01"]);
  assert.equal(result.differences.all.inconclusive, true);
  assert.deepEqual(result, compare(a, b));
  assert.deepEqual(interval([5, 5, 5]), { delta: 5, low: 5, high: 5, inconclusive: false });
});
test("blind sheet hides identity and tally restores both sides", () => {
  const a = run("挪一下"),
    b = run("让个座");
  const { sheet, key } = blind(a, b, 42);
  assert.deepEqual({ sheet, key }, blind(a, b, 42));
  assert.equal(new Set(key.map((k) => k.baseline)).size, 2);
  assert.ok(!JSON.stringify(sheet).includes("baseline"));
  assert.throws(() => tally(sheet, key), /grade/);
  for (const [i, line] of sheet.entries()) {
    for (const side of ["A", "B"]) {
      line["adequacy" + side] = i === 0 && side === key[i].baseline ? 3 : 0;
      line["fluency" + side] = i === 0 && side !== key[i].baseline ? 2 : 0;
    }
  }
  const result = tally(sheet, key);
  assert.deepEqual(result.baseline.adequacy.counts, [179, 0, 0, 1]);
  assert.deepEqual(result.candidate.fluency.counts, [179, 0, 1, 0]);
  assert.throws(() => tally(sheet, key.slice(1)), /all judgments/);
  sheet[0].A = "换了";
  assert.throws(() => tally(sheet, key), /Wrong key/);
});
