import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { buildUsageViews, percentileBucket } from "./aggregate.mjs";
import { main } from "./index.mjs";
import { assertOutsideRepository } from "./paths.mjs";
import { renderDashboard } from "./render.mjs";
import { downloadsByChannel, parseCsv, summarizeReleases } from "./sources.mjs";
import { mergeUsage, parseUsageExport } from "./usage-export.mjs";

const row = (overrides, latency) => ({
  version: "9.1.0",
  arch: "x64",
  source: "xx",
  target: "yy",
  profile: "automatic",
  reader: "reader-alpha",
  routing: "default",
  backend: "cpu",
  fallback: "none",
  latency,
  ...overrides,
});

const exportText = (days) => JSON.stringify({ schema: 1, days });
const fixture = exportText([
  {
    day: "2030-01-01",
    summaries: 3,
    sessions: [
      row({}, [4, 3, 2, 1, 0, 0, 0]),
      row({ reader: "reader-beta", arch: "arm64", fallback: "slow-start" }, [1, 1, 1, 0, 0, 0, 0]),
      row({ source: "zz", reader: "reader-rare-marker" }, [2, 1, 0, 0, 0, 0, 0]),
    ],
  },
  {
    day: "2030-01-02",
    summaries: 1,
    sessions: [
      row({ reader: "reader-beta", arch: "arm64", fallback: "slow-start" }, [0, 0, 2, 0, 0, 0, 1]),
    ],
  },
]);
const views = () => buildUsageViews(parseUsageExport(fixture));

test("percentiles come from bucket counts", () => {
  assert.equal(percentileBucket([5, 5, 0, 0, 0, 0, 0], 0.5), "< 500 ms");
  assert.equal(percentileBucket([5, 5, 0, 0, 0, 0, 0], 0.51), "< 1 s");
  assert.equal(percentileBucket([0, 0, 0, 0, 0, 3, 9], 0.95), "≥ 8 s");
  assert.equal(percentileBucket([0, 0, 0, 0, 0, 0, 4], 0.5), null);
  const view = views().latency.find((c) => c.values[0] === "reader-alpha");
  assert.deepEqual([view.sessions, view.p50, view.p95], [10, "< 1 s", "< 4 s"]);
});

test("sessions without latency do not shift percentiles", () => {
  const beta = views().latency.find((c) => c.values[0] === "reader-beta");
  assert.equal(beta.sessions, 5);
});

test("cells under five sessions are removed from views", () => {
  const v = views();
  assert.ok(!v.readerBySource.some((c) => c.values.includes("zz")));
  assert.ok(
    v.readerBySource.some((c) => c.values.join() === "xx,reader-alpha" && c.sessions === 10),
  );
  assert.ok(!v.latency.some((c) => c.values[0] === "reader-rare-marker"));
  assert.equal(v.fallbacks.find((c) => c.values[0] === "slow-start").sessions, 6);
});

test("suppressed values are absent from the page source", () => {
  const html = renderDashboard({
    usage: views(),
    github: null,
    store: null,
    generatedAt: "2030-01-03T00:00:00Z",
  });
  for (const hidden of ["reader-rare-marker", "zz"]) assert.ok(!html.includes(hidden), hidden);
  assert.ok(html.includes("reader-alpha"));
  assert.ok(html.includes('id="dashboard-data"'));
  assert.ok(!html.includes("Active users"));
});

test("embedded data cannot close its script element", () => {
  const html = renderDashboard({
    usage: null,
    github: null,
    store: { columns: ["a"], rows: [["</script><b>x"]] },
    generatedAt: "t",
  });
  assert.equal(html.split("</script>").length, 2);
  assert.ok(!html.includes("<b>x"));
});

test("Store and GitHub counts are never added", () => {
  const assets = summarizeReleases([
    {
      tag_name: "v9.1.0",
      prerelease: false,
      assets: [{ name: "Meowcal.Sub_9.1.0_x64-setup.exe", download_count: 1111 }],
    },
  ]);
  const html = renderDashboard({
    usage: null,
    github: { assets, byChannel: downloadsByChannel(assets) },
    store: parseCsv(Buffer.from("Date,Acquisitions\n2030-01-01,2222\n")),
    generatedAt: "t",
  });
  assert.ok(html.includes("1,111") && html.includes("2222"));
  assert.ok(!html.includes("3,333") && !html.includes("3333"));
});

test("releases are split by channel and asset kind, skipping Core and drafts", () => {
  const rows = summarizeReleases([
    { tag_name: "core-v9.0.0", assets: [{ name: "core.zip", download_count: 50 }] },
    { tag_name: "v9.2.0", draft: true, assets: [{ name: "x-setup.exe", download_count: 7 }] },
    {
      tag_name: "v9.2.0-rc.1",
      prerelease: true,
      assets: [{ name: "Meowcal.Sub_9.2.0_x64-portable.zip", download_count: 2 }],
    },
    {
      tag_name: "v9.1.0",
      assets: [
        { name: "a-setup.exe", download_count: 3 },
        { name: "b-setup.exe", download_count: 4 },
        { name: "MeowcalSub-1.0.0.0-x64-Release.msix", download_count: 5 },
      ],
    },
  ]);
  assert.deepEqual(downloadsByChannel(rows), [
    { values: ["Pre-release", "Portable ZIP"], downloads: 2 },
    { values: ["Stable", "Installer"], downloads: 7 },
    { values: ["Stable", "MSIX"], downloads: 5 },
  ]);
});

test("Partner Center CSV handles BOM, quotes, CRLF and UTF-16", () => {
  const text = '﻿Name,Note,Count\r\n"Alpha, Inc","say ""hi""",3\r\nBeta,"two\nlines",4\r\n';
  assert.deepEqual(parseCsv(Buffer.from(text)), {
    columns: ["Name", "Note", "Count"],
    rows: [
      ["Alpha, Inc", 'say "hi"', "3"],
      ["Beta", "two\nlines", "4"],
    ],
  });
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("A,B\n1\n", "utf16le")]);
  assert.deepEqual(parseCsv(utf16), { columns: ["A", "B"], rows: [["1", ""]] });
  assert.throws(() => parseCsv(Buffer.from("")), /empty/);
});

test("the export parser rejects other shapes", () => {
  assert.throws(() => parseUsageExport("nope"), /JSON/);
  assert.throws(() => parseUsageExport('{"schema":5,"days":[]}'), /Unsupported/);
  assert.throws(
    () =>
      parseUsageExport(
        exportText([{ day: "2030-01-01", summaries: 1, sessions: [row({}, [1, 2])] }]),
      ),
    /latency/,
  );
  assert.throws(
    () => parseUsageExport(exportText([{ day: "bad", summaries: 1, sessions: [] }])),
    /malformed/,
  );
  const merged = mergeUsage([parseUsageExport(fixture), parseUsageExport(fixture)]);
  assert.equal(buildUsageViews(merged).acceptedSummaries, 8);
});

test("output and input paths inside the repository are refused", async () => {
  const inside = path.resolve(import.meta.dirname, "..", "..", "dashboard.html");
  assert.throws(() => assertOutsideRepository(inside, "output"), /inside the repository/);
  assert.throws(
    () => assertOutsideRepository(path.dirname(inside), "output"),
    /inside the repository/,
  );
  assert.doesNotThrow(() =>
    assertOutsideRepository(path.join(tmpdir(), "x", "dashboard.html"), "output"),
  );
  await assert.rejects(main(["--out", inside]), /inside the repository/);
  await assert.rejects(
    main([
      "--out",
      path.join(tmpdir(), "d.html"),
      "--usage-file",
      path.join(import.meta.dirname, "index.mjs"),
    ]),
    /inside the repository/,
  );
});

test("the command writes a page from files and injected GitHub data", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adoption-"));
  try {
    await writeFile(path.join(dir, "usage.json"), fixture);
    await writeFile(path.join(dir, "store.csv"), "Date,Acquisitions\n2030-01-01,2\n");
    const out = path.join(dir, "out", "page.html");
    await main(
      [
        "--out",
        out,
        "--usage-file",
        path.join(dir, "usage.json"),
        "--partner-csv",
        path.join(dir, "store.csv"),
        "--github",
      ],
      {
        releases: async () => [
          { tag_name: "v9.1.0", assets: [{ name: "a-setup.exe", download_count: 9 }] },
        ],
        now: () => new Date("2030-02-01T00:00:00Z"),
      },
    );
    const html = await readFile(out, "utf8");
    assert.ok(
      html.includes("2030-02-01") && html.includes("a-setup.exe") && html.includes("Acquisitions"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fetching needs HTTPS, a valid month and an environment token", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adoption-"));
  const out = path.join(dir, "p.html");
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([String(url), init.headers.Authorization]);
    return { ok: true, text: async () => fixture };
  };
  try {
    await assert.rejects(
      main(["--out", out, "--usage-month", "2030-01"], { env: {} }),
      /MEOWCAL_FEEDBACK_URL/,
    );
    await assert.rejects(
      main(["--out", out, "--usage-month", "2030-13"], { env: {} }),
      /Invalid month/,
    );
    const http = { MEOWCAL_FEEDBACK_URL: "http://example.test", USAGE_EXPORT_TOKEN: "t" };
    await assert.rejects(
      main(["--out", out, "--usage-month", "2030-01"], { env: http, fetchImpl }),
      /HTTPS/,
    );
    const env = {
      MEOWCAL_FEEDBACK_URL: "https://example.test",
      USAGE_EXPORT_TOKEN: "fictional-token",
    };
    await main(["--out", out, "--usage-month", "2030-01"], { env, fetchImpl });
    assert.deepEqual(seen, [
      ["https://example.test/v4/usage/export/2030-01", "Bearer fictional-token"],
    ]);
    assert.ok(!(await readFile(out, "utf8")).includes("fictional-token"));
    await assert.rejects(
      main(["--out", out, "--usage-month", "2030-01"], {
        env,
        fetchImpl: async () => ({ ok: false, status: 404 }),
      }),
      /status 404/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("help is returned without an output path", async () => {
  assert.match(await main([]), /Usage:/);
});

const COUNT_VIEWS = [
  "profileMix",
  "choices",
  "readerBySource",
  "languagePairs",
  "backends",
  "fallbacks",
  "versions",
];
const total = (cells) => cells.reduce((sum, cell) => sum + cell.sessions, 0);

test("no removed count can be recovered by subtracting one view from another", () => {
  // 10 default-choice sessions are kept; 3 user-choice sessions (same profile) are removed, and
  // so are 4 sessions of a separate reader and language pair. The counts 3 and 13 and 4 are
  // distinctive: 13 is the profile total a leaky page would show next to the visible 10.
  const data = parseUsageExport(
    exportText([
      {
        day: "2030-01-01",
        summaries: 2,
        sessions: [
          row({}, [4, 3, 2, 1, 0, 0, 0]),
          row({ routing: "user" }, [1, 1, 1, 0, 0, 0, 0]),
          row(
            { source: "ww", target: "vv", reader: "reader-quiet", backend: "npu" },
            [2, 2, 0, 0, 0, 0, 0],
          ),
        ],
      },
    ]),
  );
  const v = buildUsageViews(data);
  const totals = COUNT_VIEWS.map((name) => total(v[name]));
  assert.deepEqual([...new Set(totals)], [10], "every view sums to the same retained total");
  assert.equal(total(v.latency), 10);
  const html = renderDashboard({ usage: v, github: null, store: null, generatedAt: "t" });
  const embedded = JSON.parse(
    html.match(/<script type="application\/json" id="dashboard-data">([\s\S]*?)<\/script>/)[1],
  );
  assert.deepEqual(embedded.usage, JSON.parse(JSON.stringify(v)));
  for (const text of [html, JSON.stringify(embedded)]) {
    for (const hidden of ["reader-quiet", "npu", "ww", "vv", '"user"', ">13<", ">3<", ">4<"]) {
      assert.ok(!text.includes(hidden), hidden);
    }
  }
});

test("cells under five timed sessions stay out of usage and latency tables", () => {
  const data = parseUsageExport(
    exportText([{ day: "2030-01-01", summaries: 1, sessions: [row({}, [2, 1, 0, 0, 0, 0, 9])] }]),
  );
  const v = buildUsageViews(data);
  for (const name of [...COUNT_VIEWS, "latency"]) assert.deepEqual(v[name], []);
});

test("a directory named like a parent segment inside the repository is refused", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  assert.throws(
    () => assertOutsideRepository(path.join(root, "..exports", "page.html"), "output"),
    /inside the repository/,
  );
});

test("a dangling output link cannot create private files inside the checkout", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adoption-link-"));
  try {
    const repo = path.join(dir, "repo");
    await mkdir(repo);
    const link = path.join(dir, "out");
    const windows = process.platform === "win32";
    await symlink(path.join(repo, "private"), link, windows ? "junction" : "file");
    const target = windows ? path.join(link, "dashboard.html") : link;
    assert.throws(() => assertOutsideRepository(target, "output", repo));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const errors = (ocr, extra = {}) => ({
  CAPTURE_FAILED: 0,
  DISPLAY_CHANGED: 0,
  OCR_FAILED: ocr,
  OVERLAY_SEND_FAILED: 0,
  TRANSLATION_FAILED: 0,
  TRANSLATION_TIMEOUT: 0,
  ...extra,
});
const observed = (n, measured, counts) =>
  parseUsageExport(
    JSON.stringify({
      schema: 2,
      days: [
        {
          day: "2030-01-01",
          summaries: 2,
          sessions: [
            row({ measuredSessions: measured, errorCounts: counts }, [n, 0, 0, 0, 0, 0, 0]),
          ],
        },
      ],
    }),
  );

test("schema 2 error denominators exclude legacy sessions, including merged days", () => {
  const old = parseUsageExport(
    exportText([{ day: "2030-01-01", summaries: 1, sessions: [row({}, [20, 0, 0, 0, 0, 0, 0])] }]),
  );
  const usage = buildUsageViews(
    mergeUsage([old, observed(20, 10, errors(5)), observed(10, 10, errors(5))]),
  );
  assert.deepEqual(usage.errors, [{ code: "OCR_FAILED", affected: 10, measured: 20 }]);
  const html = renderDashboard({ usage, generatedAt: "test" });
  assert.match(html, /50.0%/);
  assert.ok(!html.includes("CAPTURE_FAILED"));
  assert.deepEqual(views().errors, []);
});

test("sparse or inferable complementary error cells stay out of the page and embedded data", () => {
  for (const data of [
    observed(10, 10, errors(4)),
    observed(10, 10, errors(8)),
    observed(14, 10, errors(5)),
    observed(4, 4, errors(4)),
  ]) {
    const usage = buildUsageViews(data);
    assert.deepEqual(usage.errors, []);
    assert.ok(!renderDashboard({ usage, generatedAt: "test" }).includes("OCR_FAILED"));
  }
  assert.throws(() => observed(10, 11, errors(5)), /denominator/);
  assert.throws(() => observed(10, 8, errors(9)), /error counts/);
  assert.throws(() => observed(10, 10, errors(5, { RAW_ERROR: "path" })), /error counts/);
});

test("five failed sessions with no translations or timings still show a 100% error share", () => {
  const data = observed(5, 5, errors(5));
  data.rows[0].latency = [0, 0, 0, 0, 0, 0, 5];
  const usage = buildUsageViews(data);
  assert.deepEqual(usage.latency, []);
  assert.deepEqual(usage.errors, [{ code: "OCR_FAILED", affected: 5, measured: 5 }]);
  const html = renderDashboard({ usage, generatedAt: "test" });
  assert.match(html, /100\.0%/);
  assert.match(html, /without a translation or timing/);
  // Six unrelated legacy observations cannot silence five untimed failures.
  const legacy = observed(6, 0, errors(0));
  legacy.rows[0].source = "other";
  assert.deepEqual(buildUsageViews(mergeUsage([data, legacy])).errors, usage.errors);
});

test("error coverage has its own five-session threshold per group across days", () => {
  const untimed = (source, n, day) => {
    const data = observed(n, n, errors(n));
    Object.assign(data.rows[0], { source, day, latency: [0, 0, 0, 0, 0, 0, n] });
    return data;
  };
  const usage = buildUsageViews(
    mergeUsage([
      observed(5, 5, errors(0)),
      untimed("failed", 2, "2030-01-01"),
      untimed("failed", 3, "2030-01-02"),
      untimed("rare-a", 4, "2030-01-01"),
      untimed("rare-b", 4, "2030-01-02"),
    ]),
  );
  assert.deepEqual(usage.errors, [{ code: "OCR_FAILED", affected: 5, measured: 10 }]);
  assert.equal(total(usage.latency), 5);
  const html = renderDashboard({ usage, generatedAt: "test" });
  assert.match(html, /50\.0%/);
  assert.doesNotMatch(html, /rare-a|rare-b/);
});

test("v3 reports distinct installation counts per period and suppresses tiny error cohorts", () => {
  const codes = [
    "CAPTURE_FAILED",
    "DISPLAY_CHANGED",
    "OCR_FAILED",
    "OVERLAY_SEND_FAILED",
    "TRANSLATION_FAILED",
    "TRANSLATION_TIMEOUT",
  ];
  const counts = (active, affected) => ({
    activeInstallations: active,
    affectedInstallations: Object.fromEntries(
      codes.map((code) => [code, code === "OCR_FAILED" ? affected : 0]),
    ),
  });
  const data = parseUsageExport(
    JSON.stringify({
      schema: 3,
      month: "2030-01",
      installations: counts(32, 6),
      days: [
        {
          day: "2030-01-01",
          summaries: 4,
          sessions: [],
          installations: counts(12, 1),
          coverage: "schema3-only",
        },
        {
          day: "2030-01-02",
          summaries: 9,
          sessions: [],
          installations: counts(18, 6),
          coverage: "all-reporting-schemas",
        },
      ],
    }),
  );
  const views = buildUsageViews(data);
  assert.deepEqual(
    views.activeDaily.map((row) => row.activeInstallations),
    [12, 18],
  );
  assert.deepEqual(views.activeMonthly, [{ month: "2030-01", activeInstallations: 32 }]);
  assert.deepEqual(views.archivedSchema3Days, ["2030-01-01"]);
  const html = renderDashboard({ usage: views, generatedAt: "test" });
  assert.ok(html.includes("Do not compare those totals directly"));
  assert.ok(html.includes("current month may be incomplete"));
  assert.ok(!html.includes("opted-in"));
  assert.deepEqual(views.deviceErrors, [
    { month: "2030-01", code: "OCR_FAILED", affected: 6, measured: 32 },
  ]);
  assert.throws(
    () =>
      parseUsageExport(
        JSON.stringify({ schema: 3, month: "2030-01", installations: counts(2, 3), days: [] }),
      ),
    /Invalid installation/,
  );
});

test("schema 4 estimates permit a missing first report and never display an impossible percentage", () => {
  const errorCodes = [
    "CAPTURE_FAILED",
    "DISPLAY_CHANGED",
    "OCR_FAILED",
    "OVERLAY_SEND_FAILED",
    "TRANSLATION_FAILED",
    "TRANSLATION_TIMEOUT",
  ];
  const installations = {
    activeInstallations: 0,
    affectedInstallations: Object.fromEntries(
      errorCodes.map((code) => [code, code === "OCR_FAILED" ? 5 : 0]),
    ),
    estimated: true,
  };
  const input = JSON.stringify({
    schema: 4,
    month: "2030-01",
    installations,
    days: [
      {
        day: "2030-01-01",
        summaries: 1,
        installations,
        coverage: "all-reporting-schemas",
        sessions: [],
      },
    ],
  });
  const usage = buildUsageViews(parseUsageExport(input));
  assert.equal(usage.activeMonthly[0].estimated, true);
  assert.deepEqual(usage.deviceErrors[0], {
    month: "2030-01",
    code: "OCR_FAILED",
    affected: 5,
    measured: 0,
    estimated: true,
  });
  const html = renderDashboard({ usage, generatedAt: "2030-01-02T00:00:00Z" });
  assert.ok(html.includes("≈ 5"));
  assert.ok(!html.includes("Infinity%"));
  assert.throws(
    () => parseUsageExport(input.replaceAll('"estimated":true', '"estimated":false')),
    /Invalid installation counters/,
  );
});
