// The usage routes over an in-memory database, for tests.
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { routeUsage, UsageCounters } from "./usage.mjs";

export const fixture = (version) =>
  JSON.parse(readFileSync(new URL(`./usage-example.v${version}.json`, import.meta.url), "utf8"));

export function receiver(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  if (!crypto.subtle.timingSafeEqual)
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual });
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows };
    },
  };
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
  const env = {
    USAGE_RELEASE_VERSIONS: "0.20.1,0.16.0",
    USAGE_EXPORT_TOKEN: "u".repeat(48),
    USAGE_LIMIT: { limit: async () => ({ success: true }) },
  };
  const counters = new UsageCounters({ storage }, env);
  env.USAGE = { idFromName: () => 1, get: () => ({ fetch: (request) => counters.fetch(request) }) };
  const when = (day) => (counters.now = () => Date.parse(day + "T12:00:00Z"));
  when("2027-01-01");
  const post = (body, version = body.schema) => {
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    const path = `/v${version}/usage`;
    return routeUsage(
      new Request("https://receiver.test" + path, {
        method: "POST",
        body: bytes,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(bytes.length),
        },
      }),
      env,
      path,
    );
  };
  const get = (schema, month, auth = true) => {
    const path = `/v${schema}/usage/export/${month}`;
    return routeUsage(
      new Request("https://receiver.test" + path, {
        headers: auth ? { Authorization: "Bearer " + env.USAGE_EXPORT_TOKEN } : {},
      }),
      env,
      path,
    );
  };
  return { db, when, post, get };
}
