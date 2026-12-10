import { MAX_ISSUE_BODY } from "./markdown-contract.mjs";
import { markdownIssue } from "./markdown.mjs";
import { newFileId, readPublicFile, storePublicFiles } from "./v3.mjs";
import { isPublic, isV3, minBytes, maxBytes, readSubmission } from "./submission.mjs";
import {
  appBotLogin,
  createIssue,
  issuePayload,
  findIssue,
  installationToken,
  validType,
} from "./github.mjs";
import {
  ARCHIVE_GRACE,
  PUBLIC_ORPHAN_GRACE,
  ReportRetention,
  migrateRetention,
} from "./retention.mjs";

const DAILY_REPORTS = 120;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const WINDOWS = /^Windows (10|11) \(build \d{4,6}\)$/;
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
  const windows = request.headers.get("X-App-Windows");
  return UUID.test(id) && validType(type) && VERSION.test(version)
    ? { id, type, version, ...(WINDOWS.test(windows) ? { windows } : {}) }
    : null;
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
      if (request.method === "GET" && pathname.startsWith("/v1/files/"))
        return await env.REPORTS.get(env.REPORTS.idFromName("repository")).fetch(request);
      if (
        request.method === "POST" &&
        ["/v1/reports", "/v2/reports", "/v3/reports"].includes(pathname)
      ) {
        if (
          !metadata(request) ||
          request.headers.get("Content-Type") !== "application/octet-stream"
        )
          return reply(400);
        const length = request.headers.get("Content-Length");
        if (isV3(request) && !/^\d+$/.test(length)) return reply(413);
        const size = Number(length);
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
    if (!columns.has("file_ids")) this.sql.exec("ALTER TABLE reports ADD COLUMN file_ids TEXT");
    migrateRetention(this.sql);
    this.retention = new ReportRetention(this);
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
      const pathname = new URL(request.url).pathname;
      if (pathname.startsWith("/v1/files/")) {
        return readPublicFile(this.env.PUBLIC_FILES, pathname, (id) =>
          this.one(
            `SELECT 1 FROM reports, json_each(reports.file_ids) AS file
             WHERE reports.issue IS NOT NULL AND reports.public_state=0 AND file.value=? LIMIT 1`,
            id,
          ),
        );
      }
      const number = Number(pathname.split("/")[3]);
      const row = this.one("SELECT * FROM reports WHERE issue=?", number);
      if (!row || !row.has_archive || row.archive_state === 2) return reply(404);
      let token;
      const getToken = () => (token ??= this.token());
      let status;
      for (let page = 0; page < 8; page++) {
        try {
          status = await this.retention.review(row, getToken);
        } catch (error) {
          // A failed public-object delete cannot restore an expired private archive.
          if (this.one("SELECT archive_state FROM reports WHERE id=?", row.id).archive_state === 2)
            return reply(404);
          throw error;
        }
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
    const hasFiles = existing?.file_ids && existing.file_ids !== "[]";
    const expired =
      existing &&
      !existing.issue &&
      (existing.archive_state ||
        (hasFiles && existing.public_state !== 0) ||
        Date.now() >= existing.created + (hasFiles ? PUBLIC_ORPHAN_GRACE : ARCHIVE_GRACE));
    if (existing) {
      if (
        existing.version !== version ||
        existing.type !== type ||
        isPublic(request) !== !!existing.public_digest ||
        isV3(request) !== !!existing.public_digest?.startsWith("v3:")
      )
        return reply(409);
      if (existing.issue && !isPublic(request)) return reply(200, { issueNumber: existing.issue });
      if (expired && !isV3(request)) return this.expiredReceipt(existing);
    }
    // One isolate also serves downloads. Keep aggregate buffered upload memory bounded.
    if (
      this.largeUpload ||
      (isV3(request) && this.uploading.size) ||
      this.uploading.size >= 2 ||
      this.uploading.has(id) ||
      this.retention.active.has(id)
    )
      return reply(503);
    this.uploading.add(id);
    if (isV3(request)) this.largeUpload = true;
    try {
      const submission =
        !existing?.attempted || isPublic(request) ? await readSubmission(request) : null;
      if ((!existing?.attempted || isPublic(request)) && !submission) return reply(400);
      if (existing && isPublic(request) && existing.public_digest !== submission.digest)
        return reply(409);
      if (expired) {
        if (hasFiles && existing.attempted && existing.next_check > Date.now()) return reply(503);
        this.uploading.delete(id);
        return await this.expiredReceipt(existing, hasFiles);
      }
      if (existing?.issue) return reply(200, { issueNumber: existing.issue });
      if (existing?.attempted) {
        if (Date.now() - existing.attempted < 30000) return reply(503);
        return this.receipt(id, await this.lookup(report, await this.token()));
      }
      const ids = existing?.file_ids
        ? JSON.parse(existing.file_ids)
        : submission.files?.map(newFileId);
      const issue = ids
        ? markdownIssue(submission.issue, new URL(request.url).origin, ids)
        : submission.issue;
      if (ids && !issue) return reply(400);
      const payload = issuePayload({ ...report, publicIssue: issue });
      if (ids && [...payload.body].length > MAX_ISSUE_BODY)
        return reply(413, { error: "FEEDBACK_BODY_TOO_LONG" });
      return await this.submit(report, submission, ids, payload);
    } finally {
      if (isV3(request)) this.largeUpload = false;
      this.uploading.delete(id);
    }
  }

  async expiredReceipt(existing, hasFiles = false) {
    await this.retention.review(existing, () => this.token());
    const row = this.one(
      "SELECT issue,archive_state,public_state FROM reports WHERE id=?",
      existing.id,
    );
    return row.issue
      ? reply(200, { issueNumber: row.issue })
      : reply(row.archive_state || (hasFiles && row.public_state > 0) ? 410 : 503);
  }

  async submit(report, { ciphertext, files, digest }, ids, payload) {
    const { id, version, type } = report;
    const now = Date.now();
    const today = now - (now % 86400000);
    this.sql.exec(
      `INSERT OR IGNORE INTO reports (id,type,version,created,next_check,public_digest,has_archive,file_ids,public_state)
      SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM reports WHERE created>=?)<?`,
      id,
      type,
      version,
      now,
      now + (ids?.length ? PUBLIC_ORPHAN_GRACE : ARCHIVE_GRACE),
      digest,
      Number(!!ciphertext.length),
      ids ? JSON.stringify(ids) : null,
      ids?.length ? 0 : 2,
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
    if (ids?.length) await storePublicFiles(this.env.PUBLIC_FILES, files, ids);
    const token = await this.token();
    const owned = this.one(
      "UPDATE reports SET attempted=? WHERE id=? AND attempted IS NULL AND issue IS NULL RETURNING id",
      now,
      id,
    );
    if (!owned) return reply(503);
    const created = await this.create(payload, token);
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
  create(payload, token) {
    return createIssue(payload, token);
  }

  botLogin() {
    return appBotLogin(this.env);
  }

  lookup(report, token) {
    return findIssue(report, token, () => this.botLogin());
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
