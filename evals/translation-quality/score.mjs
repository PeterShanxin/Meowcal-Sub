import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const file = new URL("dialogue.tsv", import.meta.url);
const columns = "id language category context source reference alternate require forbid max".split(
  " ",
);
const categories =
  "everyday idiom address numbers negation subject politeness question fragment interjection ocr sign".split(
    " ",
  );
const languages = ["en", "ja", "ko"];
const extra = ["everyday", "idiom", "numbers", "negation", "fragment"];

export function check(condition, message) {
  if (!condition) throw new Error(message);
}
const normalize = (text) =>
  text
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
const traditional =
  /[這個們來說話聽見會還沒嗎請謝對別讓過當裡裏後發現時點鐘錢車門開關東買賣學長師爺媽愛電腦機麵飯飲體頭髮書寫讀氣風雲動場邊樓實應該給從為與無帶將進離經辦麼樣誰處間問題轉錯認識龍貓魚馬鳥臺萬億圓隻張兩幾覺遠達遲總緊準備傳遞燈熱燙湯傘傢債價駛員專區號醫藥術聲響歡樂廣險壞賬賽贏輸結續終網線試驗證護權許變換調單獨親輕靜壓掃盡夠餓飽飄藍綠紅黃]/u;
const foreign =
  /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}]/u;
const explanation =
  /^(?:翻译|译文|译为|中文|答案|translation|answer)[:：]|(?:注释|解释|说明|备注|原文|直译|意思是)[:：]|(?:这句话|这句台词|原文|这里的).{0,12}(?:意思|指的是|表示|翻译)/iu;

export function flags(row, output) {
  const text = normalize(output);
  if (!text) return ["empty"];
  const issues = [];
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const native = {
    ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
    ko: /\p{Script=Hangul}/u,
    en: /[a-z]{3,}/i,
  };
  if (text.toLowerCase() === normalize(row.source).toLowerCase() || native[row.language].test(text))
    issues.push("source");
  if (!han || foreign.test(text) || latin > han) issues.push("script");
  if (traditional.test(text)) issues.push("traditional");
  if (
    row.require &&
    row.require
      .split(",")
      .some((group) => !group.split("|").some((term) => text.includes(normalize(term))))
  )
    issues.push("require");
  if (row.forbid && row.forbid.split("|").some((term) => text.includes(normalize(term))))
    issues.push("forbid");
  if ([...text].length > Number(row.max)) issues.push("length");
  if (explanation.test(text)) issues.push("explanation");
  return issues;
}

export function validate(raw = readFileSync(file, "utf8")) {
  const [header, ...lines] = raw.replace(/\r\n/g, "\n").trimEnd().split("\n");
  check(
    header === columns.join("\t") && lines.length === 180,
    "Expected dialogue header and 180 rows",
  );
  const seen = new Set(),
    ids = new Set();
  const rows = lines.map((line) => {
    const fields = line.split("\t");
    const row = Object.fromEntries(columns.map((key, i) => [key, fields[i]]));
    const { id, language, category, source, reference, alternate } = row;
    check(
      fields.length === columns.length && fields.every((value) => value.trim() === value),
      "Bad fields: " + id,
    );
    check(
      languages.includes(language) &&
        id.startsWith(language) &&
        /^(en|ja|ko)(0[1-9]|[1-5]\d|60)$/.test(id) &&
        !ids.has(id),
      "Bad or duplicate id: " + id,
    );
    ids.add(id);
    const key = normalize(source).toLowerCase();
    check(key && !seen.has(key), "Empty or duplicate source: " + id);
    seen.add(key);
    check(
      categories.includes(category) &&
        /^\d+$/.test(row.max) &&
        Number(row.max) > 0 &&
        reference &&
        alternate !== reference,
      "Bad row: " + id,
    );
    check(!row.require || !/(^|[,|])([,|]|$)/.test(row.require), "Bad requirement: " + id);
    check(category !== "subject" || row.context, "Missing context: " + id);
    check(!row.forbid || !/(^|\|)(\||$)/.test(row.forbid), "Bad exclusion: " + id);
    for (const answer of [reference, alternate].filter(Boolean)) {
      const issues = flags(row, answer);
      check(!issues.length, id + " reference: " + issues.join(", "));
    }
    return row;
  });
  for (const language of languages) {
    for (const category of categories) {
      const expected =
        language !== "en" ? 5 : category === "subject" ? 0 : extra.includes(category) ? 6 : 5;
      check(
        rows.filter((row) => row.language === language && row.category === category).length ===
          expected,
        "Bad count: " + language + "/" + category,
      );
    }
  }
  return rows;
}
export const rows = validate();
export const setHash = createHash("sha256").update(JSON.stringify(rows)).digest("hex");

function grams(chars, size) {
  const counts = new Map();
  for (let i = 0; i <= chars.length - size; i++) {
    const gram = chars.slice(i, i + size).join("");
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

export function overlap(output, reference) {
  const left = [...normalize(output)],
    right = [...normalize(reference)];
  let precision = 0,
    recall = 0;
  const orders = Math.min(6, left.length, right.length);
  for (let n = 1; n <= orders; n++) {
    const target = grams(right, n);
    let hits = 0;
    for (const [gram, count] of grams(left, n)) hits += Math.min(count, target.get(gram) ?? 0);
    precision += hits / (left.length - n + 1);
    recall += hits / (right.length - n + 1);
  }
  return precision ? (500 * precision * recall) / (orders * (4 * precision + recall)) : 0;
}

export function readRun(records, paired = false) {
  const answers = new Map();
  for (const record of records) {
    const { id, output, latencyMs, metadata } = record;
    check(
      rows.some((row) => row.id === id) && !answers.has(id) && typeof output === "string",
      "Invalid or duplicate answer: " + id,
    );
    check(
      (!paired && record.setHash === undefined) || record.setHash === setHash,
      "Missing or mismatched setHash: " + id,
    );
    check(
      latencyMs === undefined || (Number.isFinite(latencyMs) && latencyMs >= 0),
      "Bad latency: " + id,
    );
    check(
      metadata === undefined ||
        (metadata && typeof metadata === "object" && !Array.isArray(metadata)),
      "Bad metadata: " + id,
    );
    answers.set(id, record);
  }
  check(!paired || answers.size, "Empty run has no setHash");
  return rows.map((row) => {
    const record = answers.get(row.id);
    const output = record?.output ?? "";
    const issues = record ? flags(row, output) : ["missing"];
    const chrf = Math.max(overlap(output, row.reference), overlap(output, row.alternate));
    return {
      id: row.id,
      language: row.language,
      category: row.category,
      output,
      issues,
      chrf,
      latencyMs: record?.latencyMs,
      metadata: record?.metadata,
    };
  });
}

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
function groups(lines) {
  const result = { all: lines };
  for (const line of lines) {
    for (const key of [line.language, line.category, line.language + "/" + line.category]) {
      (result[key] ??= []).push(line);
    }
  }
  return result;
}

export function report(lines) {
  const summary = {};
  for (const [key, group] of Object.entries(groups(lines))) {
    const counts = {};
    for (const line of group)
      for (const issue of line.issues) counts[issue] = (counts[issue] ?? 0) + 1;
    const times = group
      .map((line) => line.latencyMs)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    summary[key] = {
      n: group.length,
      chrf: mean(group.map((line) => line.chrf)),
      flagged: group.filter((line) => line.issues.length).length,
      counts,
      latencyMs: {
        n: times.length,
        p50: times[Math.ceil(times.length * 0.5) - 1],
        p95: times[Math.ceil(times.length * 0.95) - 1],
        max: times.at(-1),
      },
    };
  }
  return { setHash, summary, lines: lines.map(({ output, ...line }) => line) };
}

export function random(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function interval(deltas) {
  const draw = random(48102);
  const samples = Array.from({ length: 10000 }, () => {
    let sum = 0;
    for (let i = 0; i < deltas.length; i++) sum += deltas[Math.floor(draw() * deltas.length)];
    return sum / deltas.length;
  }).sort((a, b) => a - b);
  const low = samples[249],
    high = samples[9749];
  return { delta: mean(deltas), low, high, inconclusive: low <= 0 && high >= 0 };
}

export function compare(a, b) {
  const pairs = a.map((line, i) => ({
    ...line,
    delta: b[i].chrf - line.chrf,
    changed:
      line.output !== b[i].output ||
      line.issues.includes("missing") !== b[i].issues.includes("missing"),
  }));
  const differences = {};
  for (const [key, group] of Object.entries(groups(pairs))) {
    differences[key] = {
      n: group.length,
      changed: group.filter((pair) => pair.changed).length,
      ...interval(group.map((pair) => pair.delta)),
    };
  }
  return {
    setHash,
    baseline: report(a),
    candidate: report(b),
    differences,
    changed: pairs.filter((pair) => pair.changed).map((pair) => pair.id),
  };
}

export function readLines(path) {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}
export function writeLines(path, entries) {
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n", {
    flag: "wx",
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, ...args] = process.argv.slice(2);
  let result;
  if (action === "validate" && !args.length) result = { setHash, count: rows.length };
  else if (action === "template" && args.length === 1)
    writeLines(
      args[0],
      rows.map(({ id }) => ({ id, setHash, output: "" })),
    );
  else if (action === "score" && args.length === 1) result = report(readRun(readLines(args[0])));
  else if (action === "compare" && args.length === 2)
    result = compare(...args.map((path) => readRun(readLines(path), true)));
  else throw new Error("Use validate, template FILE, score RUN or compare BASE CANDIDATE");
  if (result) console.log(JSON.stringify(result, null, 2));
}
