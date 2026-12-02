import { createIssue, findIssue, installationToken, validType } from "./github.mjs";
import { ARCHIVE_GRACE, ArchiveRetention, migrateRetention } from "./retention.mjs";

const MAX_BYTES = 16 * 1024 * 1024;
const DAILY_REPORTS = 120;
const MAX_PUBLIC_BYTES = 25_000;
const AGE_HEADER = new TextEncoder().encode("age-encryption.org/v1\n");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

const reply = (status, fields = {}) =>
  Response.json(fields, {
    status,
    headers: { "Cache-Control": "no-store", ...(status === 503 ? { "Retry-After": "30" } : {}) },
  });

function metadata(request) {
  const id = request.headers.get("X-Report-Id");
  const type = request.headers.get("X-Report-Type");
  const version = request.headers.get("X-App-Version");
  return UUID.test(id) && validType(type) && VERSION.test(version) ? { id, type, version } : null;
}

const isPublic = (request) => new URL(request.url).pathname === "/v2/reports";
const minBytes = (request) => (isPublic(request) ? 6 : 100);
const maxBytes = (request) => MAX_BYTES + (isPublic(request) ? 4 + MAX_PUBLIC_BYTES : 0);

async function readReportBytes(request) {
  const size = Number(request.headers.get("Content-Length"));
  if (
    !Number.isSafeInteger(size) ||
    size < minBytes(request) ||
    size > maxBytes(request) ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (written + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, written);
      written += value.length;
    }
    return written === size ? bytes : null;
  } finally {
    reader.releaseLock();
  }
}

function isCiphertext(bytes) {
  return (
    bytes.length >= 100 && bytes.length <= MAX_BYTES && AGE_HEADER.every((b, i) => bytes[i] === b)
  );
}

async function readSubmission(request) {
  const bytes = await readReportBytes(request);
  if (!bytes) return null;
  if (!isPublic(request)) return isCiphertext(bytes) ? { ciphertext: bytes, digest: null } : null;

  const length = new DataView(bytes.buffer).getUint32(0);
  if (!length || length > MAX_PUBLIC_BYTES || bytes.length < length + 4) return null;
  const prefix = bytes.subarray(4, length + 4);
  const ciphertext = bytes.subarray(length + 4);
  if (ciphertext.length && !isCiphertext(ciphertext)) return null;
  let issue;
  try {
    issue = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(prefix));
  } catch {
    return null;
  }
  if (
    !issue ||
    typeof issue !== "object" ||
    Object.keys(issue).length !== 3 ||
    typeof issue.title !== "string" ||
    !issue.title.trim() ||
    [...issue.title].length > 120 ||
    /[\x00-\x1f\x7f-\x9f]/.test(issue.title) ||
    typeof issue.description !== "string" ||
    !issue.description.trim() ||
    [...issue.description].length > 4000 ||
    typeof issue.basic !== "boolean"
  )
    return null;
  issue = {
    title: issue.title.trim(),
    description: issue.description.trim(),
    basic: issue.basic,
    attached: !!ciphertext.length,
  };
  // Do not retain public prose in the service. Bind retry to the approved preview,
  // without hashing the randomized archive encryption or storing the prose itself.
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(issue)),
  );
  const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  return { ciphertext, issue, digest };
}

async function mayDownload(request, env) {
  if (!env.ARCHIVE_READ_TOKEN || env.ARCHIVE_READ_TOKEN.length < 32) return false;
  const header = request.headers.get("Authorization") ?? "";
  if (header.length > 512) return false;
  const digest = async (input) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
  const [actual, expected] = await Promise.all([
    digest(header),
    digest("Bearer " + env.ARCHIVE_READ_TOKEN),
  ]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}

export default {
  async scheduled(_event, env) {
    const response = await env.REPORTS.get(env.REPORTS.idFromName("repository")).fetch(
      "https://ledger.internal/sweep",
      { method: "POST" },
    );
    if (!response.ok) throw new Error("Archive sweep incomplete");
  },
  async fetch(request, env) {
    try {
      const { pathname, search, protocol } = new URL(request.url);
      if (search || protocol !== "https:") return reply(404);
      if (request.method === "POST" && (pathname === "/v1/reports" || pathname === "/v2/reports")) {
        if (
          !metadata(request) ||
          request.headers.get("Content-Type") !== "application/octet-stream"
        )
          return reply(400);
        const size = Number(request.headers.get("Content-Length"));
        if (!Number.isSafeInteger(size) || size < minBytes(request) || size > maxBytes(request))
          return reply(413);
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        if (!(await env.INTAKE_LIMIT.limit({ key: ip })).success) return reply(429);
      } else if (
        request.method === "GET" &&
        /^\/v1\/issues\/[1-9]\d{0,9}\/archive$/.test(pathname)
      ) {
        if (!(await mayDownload(request, env))) return reply(404);
      } else {
        return reply(404);
      }
      return await env.REPORTS.get(env.REPORTS.idFromName("repository")).fetch(request);
    } catch {
      return reply(503);
    }
  },
};

export class ReportLedger {
  constructor(ctx, env) {
    this.sql = ctx.storage.sql;
    this.env = env;
    this.uploading = new Set();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, version TEXT NOT NULL, created INTEGER NOT NULL,
      attempted INTEGER, issue INTEGER UNIQUE
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS report_day ON reports(created)");
    migrateRetention(this.sql);
    const columns = new Set(
      this.sql
        .exec("PRAGMA table_info(reports)")
        .toArray()
        .map((c) => c.name),
    );
    if (!columns.has("public_digest"))
      this.sql.exec("ALTER TABLE reports ADD COLUMN public_digest TEXT");
    if (!columns.has("has_archive"))
      this.sql.exec("ALTER TABLE reports ADD COLUMN has_archive INTEGER NOT NULL DEFAULT 1");
    this.retention = new ArchiveRetention(this);
  }

  one(query, ...args) {
    return this.sql.exec(query, ...args).toArray()[0];
  }

  async fetch(request) {
    if (request.method === "POST" && request.url === "https://ledger.internal/sweep") {
      await this.retention.sweep();
      return reply(200);
    }
    if (request.method === "GET") {
      const number = Number(new URL(request.url).pathname.split("/")[3]);
      const row = this.one("SELECT * FROM reports WHERE issue=?", number);
      if (!row) return reply(404);
      let token;
      const getToken = () => (token ??= this.token());
      let status;
      for (let page = 0; page < 8; page++) {
        status = await this.retention.review(row, getToken);
        if (status !== "pending" || this.uploading.has(row.id)) break;
      }
      if (status !== "available") return reply(status === "gone" ? 404 : 503);
      const object = await this.env.ARCHIVES.get("reports/" + row.id);
      return object
        ? new Response(object.body, {
            headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
          })
        : reply(404);
    }
    const report = metadata(request);
    if (!report) return reply(400);
    const { id, type, version } = report;
    const existing = this.one("SELECT * FROM reports WHERE id=?", id);
    if (existing) {
      if (
        existing.version !== version ||
        existing.type !== type ||
        isPublic(request) !== !!existing.public_digest
      )
        return reply(409);
      if (existing.issue && !isPublic(request)) return reply(200, { issueNumber: existing.issue });
      if (
        !existing.issue &&
        (existing.archive_state || Date.now() >= existing.created + ARCHIVE_GRACE)
      ) {
        await this.retention.review(existing, () => this.token());
        const resolved = this.one("SELECT issue,archive_state FROM reports WHERE id=?", id);
        if (resolved.issue) return reply(200, { issueNumber: resolved.issue });
        return reply(resolved.archive_state ? 410 : 503);
      }
    }
    // One isolate also serves downloads. Keep aggregate buffered upload memory bounded.
    if (this.uploading.size >= 2 || this.uploading.has(id) || this.retention.active.has(id))
      return reply(503);
    this.uploading.add(id);
    try {
      const submission =
        !existing?.attempted || isPublic(request) ? await readSubmission(request) : null;
      if ((!existing?.attempted || isPublic(request)) && !submission) return reply(400);
      if (existing && isPublic(request) && existing.public_digest !== submission.digest)
        return reply(409);
      if (existing?.issue) return reply(200, { issueNumber: existing.issue });
      if (existing?.attempted) {
        if (Date.now() - existing.attempted < 30000) return reply(503);
        return this.receipt(id, await this.lookup(report, await this.token()));
      }
      return await this.submit(report, submission);
    } finally {
      this.uploading.delete(id);
    }
  }

  async submit(report, { ciphertext, issue, digest }) {
    const { id, version, type } = report;
    const now = Date.now();
    const today = now - (now % 86400000);
    this.sql.exec(
      `INSERT OR IGNORE INTO reports (id,type,version,created,next_check,public_digest,has_archive)
      SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM reports WHERE created>=?)<?`,
      id,
      type,
      version,
      now,
      now + ARCHIVE_GRACE,
      digest,
      Number(!!ciphertext.length),
      today,
      DAILY_REPORTS,
    );
    const row = this.one("SELECT * FROM reports WHERE id=?", id);
    if (!row) return reply(429);
    if (row.version !== version || row.type !== type) return reply(409);
    if (row.issue) return reply(200, { issueNumber: row.issue });
    // First ciphertext wins, including concurrent retries after a lost response.
    if (ciphertext.length) {
      await this.env.ARCHIVES.put("reports/" + id, ciphertext, {
        onlyIf: new Headers({ "If-None-Match": "*" }),
      });
    }
    const token = await this.token();
    const owned = this.one(
      "UPDATE reports SET attempted=? WHERE id=? AND attempted IS NULL AND issue IS NULL RETURNING id",
      now,
      id,
    );
    if (!owned) return reply(503);
    const created = await this.create({ ...report, publicIssue: issue }, token);
    if (!created.ok) {
      // GitHub rejected this request before creating an issue. A network or 5xx
      // error is ambiguous and keeps the reservation for reconciliation.
      if ([400, 401, 403, 404, 410, 422, 429].includes(created.status)) {
        this.sql.exec("UPDATE reports SET attempted=NULL WHERE id=? AND issue IS NULL", id);
      }
      return reply(503);
    }
    const number = (await created.json()).number;
    return this.receipt(id, number);
  }

  token() {
    return installationToken(this.env);
  }
  create(report, token) {
    return createIssue(report, token);
  }

  lookup(report, token) {
    return findIssue(report, token, this.env.GITHUB_APP_ID);
  }

  receipt(id, number) {
    if (!Number.isSafeInteger(number) || number < 1) return reply(503);
    this.sql.exec(
      "UPDATE reports SET issue=?,next_check=?,archive_state=CASE WHEN has_archive=0 THEN 2 ELSE 0 END WHERE id=? AND archive_state=0",
      number,
      Date.now(),
      id,
    );
    return reply(200, { issueNumber: number });
  }
}
