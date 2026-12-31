import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { rows, setHash, readLines, writeLines, readRun, random, check, mean } from "./score.mjs";

function pairHash({ id, A, B }) {
  return createHash("sha256")
    .update(JSON.stringify([id, A, B]))
    .digest("hex");
}

export function blind(base, candidate, seed) {
  check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, "Expected unsigned 32-bit seed");
  const draw = random(seed);
  const sheet = [],
    key = [];
  for (const [i, { id, language, source, context }] of rows.entries()) {
    const flip = draw() < 0.5;
    const left = base[i].output,
      right = candidate[i].output;
    sheet.push({
      id,
      language,
      context,
      source,
      A: flip ? right : left,
      B: flip ? left : right,
      adequacyA: null,
      fluencyA: null,
      adequacyB: null,
      fluencyB: null,
    });
    key.push({ id, setHash, seed, baseline: flip ? "B" : "A", pairHash: pairHash(sheet[i]) });
  }
  return { sheet, key };
}

export function tally(sheet, key) {
  check(
    sheet.length === rows.length && key.length === rows.length,
    "Expected all judgments and keys",
  );
  const grades = {
    baseline: { adequacy: [], fluency: [] },
    candidate: { adequacy: [], fluency: [] },
  };
  for (const [i, row] of rows.entries()) {
    const rating = sheet[i];
    const entry = key[i];
    check(
      row.id === rating.id &&
        row.id === entry.id &&
        entry.setHash === setHash &&
        entry.pairHash === pairHash(rating) &&
        ["A", "B"].includes(entry.baseline),
      "Wrong key or order: " + row.id,
    );
    for (const side of ["A", "B"]) {
      const run = side === entry.baseline ? "baseline" : "candidate";
      for (const metric of ["adequacy", "fluency"]) {
        const value = rating[metric + side];
        check(
          [0, 1, 2, 3].includes(value) &&
            typeof rating[side] === "string" &&
            (rating[side].trim() || value === 0),
          "Invalid grade: " + row.id,
        );
        grades[run][metric].push(value);
      }
    }
  }
  const result = { setHash, n: rows.length };
  for (const [run, metrics] of Object.entries(grades)) {
    result[run] = {};
    for (const [metric, values] of Object.entries(metrics)) {
      result[run][metric] = {
        mean: mean(values),
        counts: [0, 1, 2, 3].map((n) => values.filter((v) => v === n).length),
      };
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, ...args] = process.argv.slice(2);
  if (action === "blind" && args.length === 5) {
    const [base, candidate, seed, sheetPath, keyPath] = args;
    const { sheet, key } = blind(
      readRun(readLines(base), true),
      readRun(readLines(candidate), true),
      Number(seed),
    );
    writeLines(keyPath, key);
    writeLines(sheetPath, sheet);
  } else if (action === "tally" && args.length === 2) {
    console.log(JSON.stringify(tally(...args.map(readLines)), null, 2));
  } else throw new Error("Use blind BASE CANDIDATE SEED SHEET KEY or tally SHEET KEY");
}
