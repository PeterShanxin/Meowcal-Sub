import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import worker, { ReportLedger } from "./worker.mjs";
import { UsageCounters } from "./usage.mjs";

export function fixture(t, beforeMigration) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const sql = {
    exec: (query, ...args) => {
      const result = db.prepare(query).all(...args);
      return { toArray: () => result };
    },
  };
  const stored = new Map();
  const publicFiles = new Map();
  const issues = [];
  const transitions = [];
  const queries = [];
  const service = { githubOnline: true, deleteOnline: true };
  let maybeCreated = false;
  const env = {
    INTAKE_LIMIT: { limit: async () => ({ success: true }) },
    ARCHIVES: {
      async put(key, value, { onlyIf }) {
        assert.equal(onlyIf.get("If-None-Match"), "*");
        if (!stored.has(key)) stored.set(key, value);
      },
      get: async (key) => stored.has(key) && { body: stored.get(key) },
      delete: async (key) => {
        if (!service.deleteOnline) throw new Error("R2 unavailable");
        stored.delete(key);
      },
    },
    PUBLIC_FILES: {
      async put(key, bytes, options) {
        if (!publicFiles.has(key)) publicFiles.set(key, { body: bytes, ...options });
      },
      get: async (key) => publicFiles.get(key),
      delete: async (keys) => {
        for (const key of keys) publicFiles.delete(key);
      },
    },
    GITHUB_APP_ID: "123",
    ARCHIVE_READ_TOKEN: "x".repeat(48),
  };
  beforeMigration?.(db);
  const storage = {
    sql,
    transactionSync(work) {
      db.exec("BEGIN");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const ledger = new ReportLedger({ storage }, env);
  env.USAGE_RELEASE_VERSIONS = "0.16.0";
  const usage = new UsageCounters({ storage }, env);
  env.USAGE = {
    idFromName: () => 1,
    get: () => ({
      fetch: (route, init) =>
        usage.fetch(typeof route === "string" ? new Request(route, init) : route),
    }),
  };
  env.USAGE_LIMIT = { limit: async () => ({ success: true }) };
  env.USAGE_EXPORT_TOKEN = "u".repeat(48);
  ledger.token = async () => "test-token";
  ledger.botLogin = async () => "meowcal-sub-feedback[bot]";
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (!service.githubOnline) return Response.json({}, { status: 503 });
    if (url.endsWith("/graphql")) {
      const { variables } = JSON.parse(opts.body);
      queries.push(variables);
      if (service.issueGone)
        return Response.json({
          data: { repository: { issue: null } },
          errors: [{ type: "NOT_FOUND", path: ["repository", "issue"] }],
        });
      const start = Number(variables.after ?? 0);
      const nodes = transitions.slice(start, start + 50);
      const last = transitions.at(-1);
      const closed = last?.__typename === "ClosedEvent";
      return Response.json({
        data: {
          repository: {
            issue: {
              number: variables.issue,
              state: closed ? "CLOSED" : "OPEN",
              closedAt: closed ? (service.closedAt ?? last.createdAt) : null,
              timelineItems: {
                nodes,
                pageInfo: {
                  hasNextPage: start + nodes.length < transitions.length,
                  endCursor: nodes.length ? String(start + nodes.length) : null,
                },
              },
            },
          },
        },
      });
    }
    if (url.includes("/search/issues?")) {
      return Response.json({
        incomplete_results: false,
        total_count: issues.length,
        items: issues.map((item, i) => ({ ...item, number: i + 1 })),
      });
    }
    if (opts.method === "POST") {
      if (service.rejectCreation) return Response.json({}, { status: 422 });
      assert.equal(url, "https://api.github.com/repos/PeterShanxin/Meowcal-Sub/issues");
      issues.push(JSON.parse(opts.body));
      if (maybeCreated) throw new Error("network timed out after GitHub accepted POST");
      return Response.json({ number: issues.length }, { status: 201 });
    }
    const number = Number(new URL(url).pathname.split("/").at(-1));
    if (service.issueGone) return Response.json({}, { status: service.issueGone });
    assert.ok(issues[number - 1]);
    // GitHub leaves performed_via_github_app empty on issues an App creates itself.
    return Response.json({
      user: { login: "meowcal-sub-feedback[bot]", type: "Bot" },
      ...issues[number - 1],
      number,
      performed_via_github_app: null,
    });
  });
  env.REPORTS = {
    idFromName: () => 1,
    get: () => ({
      fetch: (route, init) =>
        ledger.fetch(typeof route === "string" ? new Request(route, init) : route),
    }),
  };
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle, "timingSafeEqual", {
      configurable: true,
      value: timingSafeEqual,
    });
    t.after(() => delete crypto.subtle.timingSafeEqual);
  }
  return {
    db,
    usage,
    stored,
    publicFiles,
    issues,
    env,
    service,
    queries,
    event: (type, at) =>
      transitions.push({ __typename: type, createdAt: new Date(at).toISOString() }),
    read: () =>
      worker.fetch(
        new Request("https://feedback.test/v1/issues/1/archive", {
          headers: { Authorization: "Bearer " + env.ARCHIVE_READ_TOKEN },
        }),
        env,
      ),
    sweep: () => worker.scheduled({}, env),
    doFetch: (req) => worker.fetch(req, env),
    failCreate: () => {
      maybeCreated = true;
    },
  };
}

export const draft = {
  title: "Example",
  description: "Example report",
  basic: false,
  encrypted: 0,
  files: [],
};
export const id = "d33a1856-352a-4cb7-bff9-04ab2c17d174";

export function sendV3(f, meta = {}, parts = [], options = {}) {
  const json = options.json ?? Buffer.from(JSON.stringify({ ...draft, ...meta }));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(options.length ?? json.length);
  const body = Buffer.concat([prefix, json, ...parts]);
  return f.doFetch(
    new Request("https://feedback.test/v3/reports", {
      method: "POST",
      body,
      headers: {
        "X-Report-Id": options.id ?? id,
        "X-App-Version": "0.12.2",
        "X-Report-Type": "other",
        "Content-Type": "application/octet-stream",
        "Content-Length": String(body.length),
        ...options.headers,
      },
    }),
  );
}
