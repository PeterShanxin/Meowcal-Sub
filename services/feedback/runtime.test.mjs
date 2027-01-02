import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const root = dirname(fileURLToPath(import.meta.url));
const marked = readFileSync(new URL(import.meta.resolve("marked")), "utf8");

function fixture(t) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const token = randomBytes(32).toString("hex");
  const usageToken = randomBytes(32).toString("hex");
  const issues = [];
  const events = [];
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        "worker.mjs",
        "github.mjs",
        "retention.mjs",
        "submission.mjs",
        "v3.mjs",
        "markdown.mjs",
        "markdown-contract.mjs",
        "usage.mjs",
        "usage-schema.mjs",
        "usage-devices.mjs",
        "usage-estimates.mjs",
        "usage-lines.mjs",
        "usage-themes.mjs",
      ]
        .map((name) => ({ type: "ESModule", path: join(root, name) }))
        .concat({ type: "ESModule", path: join(root, "marked"), contents: marked }),
      modulesRoot: root,
      compatibilityDate: "2026-05-01",
      durableObjects: {
        REPORTS: { className: "ReportLedger", useSQLite: true },
        USAGE: { className: "UsageCounters", useSQLite: true },
      },
      r2Buckets: ["ARCHIVES", "PUBLIC_FILES"],
      ratelimits: {
        INTAKE_LIMIT: { namespace_id: "340", simple: { limit: 6, period: 60 } },
        USAGE_LIMIT: { namespace_id: "341", simple: { limit: 3, period: 60 } },
      },
      bindings: {
        GITHUB_APP_ID: "123",
        GITHUB_INSTALLATION_ID: "456",
        GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
        ARCHIVE_READ_TOKEN: token,
        USAGE_EXPORT_TOKEN: usageToken,
        USAGE_RELEASE_VERSIONS: "0.16.0",
      },
      async outboundService(request) {
        const url = new URL(request.url);
        assert.equal(url.origin, "https://api.github.com");
        if (url.pathname === "/app/installations/456/access_tokens")
          return Response.json({ token: "local-test" });
        if (url.pathname === "/graphql") {
          const { variables } = await request.json();
          const offset = Number(variables.after ?? 0);
          const nodes = events.slice(offset);
          const last = events.at(-1);
          const closed = last?.__typename === "ClosedEvent";
          return Response.json({
            data: {
              repository: {
                issue: {
                  number: variables.issue,
                  state: closed ? "CLOSED" : "OPEN",
                  closedAt: closed ? last.createdAt : null,
                  timelineItems: {
                    nodes,
                    pageInfo: {
                      hasNextPage: false,
                      endCursor: nodes.length ? String(events.length) : null,
                    },
                  },
                },
              },
            },
          });
        }
        assert.equal(url.pathname, "/repos/PeterShanxin/Meowcal-Sub/issues");
        issues.push(await request.json());
        return Response.json({ number: 183 + issues.length }, { status: 201 });
      },
    }),
  );
  t.after(() => runtime.dispose());
  return { runtime, issues, events, token, usageToken };
}

test("workerd persists one private archive and publishes only issue metadata", async (t) => {
  const { runtime, issues, events, token } = fixture(t);
  const id = randomUUID();
  // The receiver treats the payload after the protocol header as opaque.
  const bytes = Buffer.concat([Buffer.from("age-encryption.org/v1\n"), randomBytes(256)]);
  const headers = {
    "X-Report-Id": id,
    "X-Report-Type": "translation",
    "X-App-Version": "0.10.0",
    "Content-Type": "application/octet-stream",
    "Content-Length": String(bytes.length),
  };
  const send = (reportId = id) =>
    runtime.dispatchFetch("https://feedback.test/v1/reports", {
      method: "POST",
      headers: { ...headers, "X-Report-Id": reportId },
      body: bytes,
    });
  const receipt = await send();
  assert.equal(receipt.status, 200);
  assert.deepEqual(await receipt.json(), { issueNumber: 184 });
  assert.equal((await send()).status, 200);
  assert.deepEqual(issues, [
    {
      title: "App feedback · Translation quality",
      body: "App version: `0.10.0`\n\nFeedback reference: `" + id + "`",
      labels: ["source:app"],
    },
  ]);
  const url = "https://feedback.test/v1/issues/184/archive";
  assert.equal((await runtime.dispatchFetch(url)).status, 404);
  const archive = await runtime.dispatchFetch(url, {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(archive.status, 200);
  assert.deepEqual(Buffer.from(await archive.arrayBuffer()), bytes);
  const second = randomUUID();
  assert.deepEqual(await (await send(second)).json(), { issueNumber: 185 });
  events.push(
    { __typename: "ClosedEvent", createdAt: new Date(Date.now() - 40 * 86400000).toISOString() },
    { __typename: "ReopenedEvent", createdAt: new Date(Date.now() - 5 * 86400000).toISOString() },
  );
  const expired = await runtime.dispatchFetch(url, {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(expired.status, 404);
  const bucket = await runtime.getR2Bucket("ARCHIVES");
  assert.equal(await bucket.get("reports/" + id), null);
  assert.equal((await send()).status, 200);
  assert.equal(await bucket.get("reports/" + id), null);
  const entry = await runtime.getWorker();
  await entry.scheduled();
  assert.equal(await bucket.get("reports/" + second), null);
});

test("workerd keeps v3 file URLs stable and serves only public bytes without credentials", async (t) => {
  const { runtime, issues, events, token } = fixture(t);
  const id = randomUUID();
  const files = [Buffer.from("GIF89a"), Buffer.from([15, 42])];
  const archive = Buffer.concat([Buffer.from("age-encryption.org/v1\n"), randomBytes(100)]);
  const meta = Buffer.from(
    JSON.stringify({
      title: "Example",
      description: "![example](attachment:0)",
      basic: false,
      encrypted: 2,
      files: [
        { name: "图 (1).gif", type: "image/gif", size: 6 },
        { name: "example.bin", type: "application/octet-stream", size: 2 },
      ],
    }),
  );
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(meta.length);
  const send = async (binary = files[1]) => {
    const body = Buffer.concat([prefix, meta, files[0], binary, archive]);
    return runtime.dispatchFetch("https://feedback.test/v3/reports", {
      method: "POST",
      body,
      headers: {
        "X-Report-Id": id,
        "X-App-Version": "0.12.2",
        "X-Report-Type": "other",
        "Content-Type": "application/octet-stream",
        "Content-Length": String(body.length),
      },
    });
  };
  assert.deepEqual(await (await send()).json(), { issueNumber: 184 });
  assert.deepEqual(await (await send()).json(), { issueNumber: 184 });
  assert.equal((await send(Buffer.from([15, 43]))).status, 409);
  assert.equal(issues.length, 1);
  const urls = issues[0].body.match(/https:\/\/feedback\.test\/v1\/files\/[^)\s]+/g);
  assert.equal(urls.length, 2);
  const pub = await runtime.getR2Bucket("PUBLIC_FILES");
  assert.equal((await pub.list()).objects.length, 2);
  const url = "https://feedback.test/v1/issues/184/archive";
  assert.equal((await runtime.dispatchFetch(url)).status, 404);
  const auth = { headers: { Authorization: "Bearer " + token } };
  assert.deepEqual(
    Buffer.from(await (await runtime.dispatchFetch(url, auth)).arrayBuffer()),
    archive,
  );
  for (const [i, url] of urls.entries()) {
    const response = await runtime.dispatchFetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), files[i]);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      response.headers.get("Content-Type"),
      i ? "application/octet-stream" : "image/gif",
    );
  }
  events.push({
    __typename: "ClosedEvent",
    createdAt: new Date(Date.now() - 31 * 86400000).toISOString(),
  });
  assert.equal((await runtime.dispatchFetch(url, auth)).status, 404);
  for (const fileUrl of urls) assert.equal((await runtime.dispatchFetch(fileUrl)).status, 404);
  assert.deepEqual(await (await send()).json(), { issueNumber: 184 });
  assert.equal((await pub.list()).objects.length, 0);
});

test("workerd accepts a v3 upload at all three byte ceilings", async (t) => {
  const { runtime } = fixture(t);
  const MiB = 1024 * 1024;
  const body = Buffer.alloc(4 + 65536 + 36 * MiB);
  body.writeUInt32BE(65536);
  body.fill(32, 4, 4 + 65536);
  const file = { name: "example.bin", size: 10 * MiB, type: "application/octet-stream" };
  body.write(
    JSON.stringify({
      title: "Byte limits",
      description: "Two example files",
      basic: false,
      encrypted: 1,
      files: [file, file],
    }),
    4,
  );
  body.write("age-encryption.org/v1\n", 4 + 65536 + 20 * MiB);
  const response = await runtime.dispatchFetch("https://feedback.test/v3/reports", {
    method: "POST",
    body,
    headers: {
      "X-Report-Id": randomUUID(),
      "X-App-Version": "0.12.2",
      "X-Report-Type": "other",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(body.length),
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { issueNumber: 184 });
});

test("workerd scheduled sweep expires a linked public-only report", async (t) => {
  const { runtime, events, issues } = fixture(t);
  const json = Buffer.from(
    JSON.stringify({
      title: "Example",
      description: "Download",
      basic: false,
      encrypted: 0,
      files: [{ name: "example.bin", type: "application/octet-stream", size: 1 }],
    }),
  );
  const frame = Buffer.alloc(4 + json.length + 1);
  frame.writeUInt32BE(json.length);
  json.copy(frame, 4);
  const result = await runtime.dispatchFetch("https://feedback.test/v3/reports", {
    method: "POST",
    body: frame,
    headers: {
      "X-Report-Id": randomUUID(),
      "X-App-Version": "0.12.2",
      "X-Report-Type": "other",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(frame.length),
    },
  });
  assert.equal(result.status, 200);
  const [url] = issues[0].body.match(/https:\/\/feedback\.test\/v1\/files\/[^)\s]+/);
  assert.equal((await runtime.dispatchFetch(url)).status, 200);
  events.push({
    __typename: "ClosedEvent",
    createdAt: new Date(Date.now() - 31 * 86400000).toISOString(),
  });
  await (await runtime.getWorker()).scheduled();
  assert.equal((await runtime.dispatchFetch(url)).status, 404);
  assert.equal((await (await runtime.getR2Bucket("PUBLIC_FILES")).list()).objects.length, 0);
});

test("workerd counts usage summaries in daily counters behind a separate export credential", async (t) => {
  const { runtime, token, usageToken } = fixture(t);
  const body = JSON.stringify({
    schema: 1,
    summary: randomUUID(),
    sessions: [
      {
        version: "0.16.0",
        arch: "x64",
        source: "ko",
        target: "en",
        profile: "automatic",
        reader: "windows-ocr",
        routing: "default",
        backend: "cpu",
        fallback: "none",
        latency: [0, 3, 1, 0, 0, 0, 0],
      },
    ],
  });
  const send = (payload = body) =>
    runtime.dispatchFetch("https://feedback.test/v1/usage", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": String(payload.length) },
      body: payload,
    });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal((await send("{}")).status, 400);
  const day = new Date().toISOString().slice(0, 10);
  const url = `https://feedback.test/v1/usage/export/${day.slice(0, 7)}`;
  assert.equal((await runtime.dispatchFetch(url)).status, 404);
  assert.equal(
    (await runtime.dispatchFetch(url, { headers: { Authorization: "Bearer " + token } })).status,
    404,
  );
  const exported = await runtime.dispatchFetch(url, {
    headers: { Authorization: "Bearer " + usageToken },
  });
  assert.equal(exported.status, 200);
  const { days } = await exported.json();
  assert.equal(days.length, 1);
  assert.equal(days[0].day, day);
  assert.equal(days[0].summaries, 1);
  assert.deepEqual(days[0].sessions[0].latency, [0, 3, 1, 0, 0, 0, 0]);
  await (await runtime.getWorker()).scheduled();
});

test("workerd validates the desktop v2 fixture entirely inside the disposable worker", async (t) => {
  const { runtime, usageToken } = fixture(t);
  const { readFileSync } = await import("node:fs");
  const data = readFileSync(new URL("./usage-example.v2.json", import.meta.url), "utf8");
  const local = "https://feedback.test/v2/usage";
  const response = await runtime.dispatchFetch(local, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(data)),
    },
    body: data,
  });
  assert.equal(response.status, 200);
  const month = new Date().toISOString().slice(0, 7);
  const result = await runtime.dispatchFetch(local + "/export/" + month, {
    headers: { Authorization: "Bearer " + usageToken },
  });
  const row = (await result.json()).days[0].sessions[0];
  assert.equal(row.measuredSessions, 7);
  assert.equal(row.errorCounts.TRANSLATION_TIMEOUT, 7);
});

test("workerd accepts identifier-free v4 contributions once and retains the legacy route", async (t) => {
  const { runtime, usageToken } = fixture(t);
  const body = JSON.parse(readFileSync(new URL("./usage-example.v4.json", import.meta.url), "utf8"));
  const day = new Date().toISOString().slice(0, 10);
  body.contribution.day = day;
  const data = JSON.stringify(body);
  const local = "https://feedback.test/v4/usage";
  const send = () => runtime.dispatchFetch(local, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(data)) },
    body: data,
  });
  for (let i = 0; i < 2; i++) {
    const response = await send();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: true });
  }
  const auth = { headers: { Authorization: "Bearer " + usageToken } };
  const month = day.slice(0, 7);
  const url = local + "/export/" + month;
  assert.equal((await runtime.dispatchFetch(url)).status, 404);
  const result = await (await runtime.dispatchFetch(url, auth)).json();
  assert.equal(result.schema, 4);
  assert.equal(result.installations.activeInstallations, 1);
  assert.equal(result.installations.affectedInstallations.OCR_FAILED, 1);
  assert.equal(result.installations.estimated, true);
  assert.equal(result.days[0].summaries, 1);
  assert.equal(result.days[0].sessions[0].measuredSessions, 7);
  assert.ok(!JSON.stringify(result).includes(body.summary));
  const legacy = await (await runtime.dispatchFetch("https://feedback.test/v3/usage/export/" + month, auth)).json();
  assert.equal(legacy.schema, 3);
  assert.equal(legacy.installations, null);
});

test("workerd accepts a v5 summary once and exports its lines and theme", async (t) => {
  const { runtime, usageToken } = fixture(t);
  const body = JSON.parse(readFileSync(new URL("./usage-example.v5.json", import.meta.url), "utf8"));
  const day = new Date().toISOString().slice(0, 10);
  body.contribution.day = day;
  const data = JSON.stringify(body);
  const url = "https://feedback.test/v5/usage";
  for (let i = 0; i < 2; i++) {
    const response = await runtime.dispatchFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(data)),
      },
      body: data,
    });
    assert.equal(response.status, 200);
  }
  const exported = url + "/export/" + day.slice(0, 7);
  assert.equal((await runtime.dispatchFetch(exported)).status, 404);
  const result = await (
    await runtime.dispatchFetch(exported, { headers: { Authorization: "Bearer " + usageToken } })
  ).json();
  const { lines } = body.sessions[0];
  assert.deepEqual(result.days[0].sessions[0].lines, { sessions: 7, ...lines });
  assert.deepEqual(result.themes, [{ ...body.theme, devices: 1 }]);
});
