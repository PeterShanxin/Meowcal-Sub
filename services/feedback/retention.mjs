import { issueHistory } from "./github.mjs";

const DAY = 86400000;
export const PUBLIC_ORPHAN_GRACE = DAY;
export const ARCHIVE_GRACE = 30 * DAY;
const RETRY = 5 * 60000;
const BATCH = 8;

export function migrateRetention(sql) {
  // Old ledgers have only creation and receipt data. Start their first audit at
  // the beginning of the issue's timeline, regardless of the age of the upload.
  const existing = sql.exec("PRAGMA table_info(reports)").toArray();
  for (const [name, definition] of [
    ["next_check", "INTEGER NOT NULL DEFAULT 0"],
    ["history_cursor", "TEXT"],
    ["closed_at", "INTEGER"],
    ["archive_state", "INTEGER NOT NULL DEFAULT 0"], // 0 retained, 1 deletion pending, 2 deleted
  ]) {
    if (!existing.some((column) => column.name === name)) {
      sql.exec("ALTER TABLE reports ADD COLUMN " + name + " " + definition);
    }
  }
  if (!existing.some((column) => column.name === "public_state")) {
    sql.exec("ALTER TABLE reports ADD COLUMN public_state INTEGER NOT NULL DEFAULT 2");
    // Earlier public-only receipts already marked the absent archive deleted.
    // An actual expired archive, however, carries a verified deletion decision.
    sql.exec(`UPDATE reports SET
      public_state=CASE WHEN has_archive=1 AND archive_state>0 THEN 1 ELSE 0 END,
      next_check=0 WHERE file_ids IS NOT NULL AND file_ids!='[]'`);
    sql.exec("DROP INDEX IF EXISTS archive_due");
  }
  sql.exec(`CREATE INDEX IF NOT EXISTS retention_due ON reports(next_check,id)
    WHERE archive_state<2 OR public_state<2`);
}

export class ReportRetention {
  constructor(ledger) {
    this.ledger = ledger;
    this.active = new Map();
    this.sweeping = false;
  }

  async review(row, getToken) {
    if (this.active.has(row.id)) return this.active.get(row.id);
    // Earlier rows in a sweep can await network I/O while this row changes.
    row = this.ledger.one("SELECT * FROM reports WHERE id=?", row.id);
    if (row.archive_state === 2 && row.public_state === 2) return "gone";
    if (this.ledger.uploading.has(row.id)) return "pending";
    const operation = this.check(row, getToken);
    this.active.set(row.id, operation);
    try {
      return await operation;
    } finally {
      this.active.delete(row.id);
    }
  }

  async purge(row, archiveDue) {
    const { sql, env } = this.ledger;
    const archive = archiveDue && row.archive_state < 2;
    const files = row.public_state < 2;
    // Persist both decisions before either delete. A partial R2 failure retries
    // by the same keys, independently of later GitHub availability.
    sql.exec(
      `UPDATE reports SET
      archive_state=CASE WHEN ? THEN 1 ELSE archive_state END,
      public_state=CASE WHEN ? THEN 1 ELSE public_state END, next_check=? WHERE id=?`,
      Number(archive),
      Number(files),
      Date.now() + RETRY,
      row.id,
    );
    try {
      if (archive) {
        if (row.has_archive) await env.ARCHIVES.delete("reports/" + row.id);
        sql.exec("UPDATE reports SET archive_state=2 WHERE id=?", row.id);
      }
    } finally {
      if (files) {
        await env.PUBLIC_FILES.delete(JSON.parse(row.file_ids));
        sql.exec("UPDATE reports SET public_state=2 WHERE id=?", row.id);
      }
    }
    if (!archiveDue)
      sql.exec("UPDATE reports SET next_check=? WHERE id=?", row.created + ARCHIVE_GRACE, row.id);
    return archiveDue ? "gone" : "pending";
  }

  async check(row, getToken) {
    const { sql } = this.ledger;
    const now = Date.now();
    const archiveDue =
      row.archive_state === 1 ||
      !!row.issue ||
      !row.has_archive ||
      now >= row.created + ARCHIVE_GRACE;
    if (row.archive_state === 1 || row.public_state === 1) return this.purge(row, archiveDue);
    sql.exec("UPDATE reports SET next_check=? WHERE id=?", now + RETRY, row.id);
    if (!row.issue) {
      const due = row.created + (row.public_state === 0 ? PUBLIC_ORPHAN_GRACE : ARCHIVE_GRACE);
      if (due > now) {
        sql.exec("UPDATE reports SET next_check=? WHERE id=?", due, row.id);
        return "pending";
      }
      if (!row.attempted) return this.purge(row, archiveDue);
      const found = await this.ledger.lookup(row, await getToken());
      if (!found) {
        // A maintainer can edit the issue body and remove its searchable reference.
        sql.exec("UPDATE reports SET next_check=? WHERE id=?", now + DAY, row.id);
        return "pending";
      }
      this.ledger.receipt(row.id, found);
      row = this.ledger.one("SELECT * FROM reports WHERE id=?", row.id);
    }
    const page = await issueHistory(row.issue, row.history_cursor, await getToken());
    if (page.deleted) return this.purge(row, true);
    let closed = row.closed_at;
    for (const event of page.events) {
      if (event.type === "ClosedEvent" && closed === null) {
        closed = event.time;
      } else if (event.type === "ReopenedEvent" && closed !== null && event.time >= closed) {
        if (event.time >= closed + ARCHIVE_GRACE) return this.purge(row, true);
        closed = null;
      } else {
        throw new Error("Inconsistent issue timeline");
      }
    }
    if (!page.more) {
      if ((closed === null) !== (page.state === "OPEN"))
        throw new Error("Incomplete issue history");
      // GitHub can publish the timeline event a second after the issue update.
      // A different closure may appear in one field before its events arrive.
      if (closed !== null) {
        if (Math.abs(closed - page.closedAt) > 5000)
          throw new Error("Issue closure timestamps disagree");
        closed = page.closedAt;
      }
      if (closed !== null && now >= closed + ARCHIVE_GRACE) return this.purge(row, true);
    }
    const next = page.more
      ? now
      : Math.min(now + DAY, closed === null ? Infinity : closed + ARCHIVE_GRACE);
    sql.exec(
      "UPDATE reports SET closed_at=?, history_cursor=?, next_check=? WHERE id=?",
      closed,
      page.cursor ?? row.history_cursor,
      next,
      row.id,
    );
    return page.more ? "pending" : "available";
  }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const rows = this.ledger.sql
        .exec(
          "SELECT * FROM reports WHERE (archive_state<2 OR public_state<2) AND next_check<=? ORDER BY next_check,id LIMIT ?",
          Date.now(),
          BATCH,
        )
        .toArray();
      let token;
      const getToken = () => (token ??= this.ledger.token());
      let failure = false;
      for (const row of rows) {
        try {
          await this.review(row, getToken);
        } catch (error) {
          failure = true;
          // Observability is disabled, so this reaches only a live `wrangler tail`.
          // The report ID is already public in the issue footer; no report content is logged.
          console.error("Retention review failed", {
            report: row.id,
            issue: row.issue ?? null,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (failure) throw new Error("Archive sweep will retry");
    } finally {
      this.sweeping = false;
    }
  }
}
