# Feedback intake and maintainer access

For private evidence, the desktop app encrypts a ZIP for the team's age recipient before submission. The Worker stores the ciphertext in a private R2 bucket. A singleton SQLite-backed Durable Object associates each submission with one public issue in `PeterShanxin/Meowcal-Sub`. Its GitHub App adds the feedback reference and the `source:app` label. The report version determines which other fields enter the issue.

## Prepare the service

1. Create a GitHub App with **Issues: Read and write**. Install it on `PeterShanxin/Meowcal-Sub` only. Create the `source:app` label in that repository. The Worker requests installation tokens restricted to that repository and permission.
2. From `services/feedback`, create the private R2 bucket `meowcal-feedback-archives` and disable public access. Before upgrading an existing bucket, remove any lifecycle rule that deletes `reports/` objects based on their age, including a bucket-wide expiration rule. The Worker manages expiry using GitHub issue history. Leave Worker observability disabled. The receipt ledger retains the issue number, category, version, random submission ID and timestamps for idempotency.
3. Configure Worker secrets `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY` and `ARCHIVE_READ_TOKEN`. The app key must be PKCS#8 PEM. Convert GitHub's generated RSA key with `openssl pkcs8 -topk8 -nocrypt` using private input and output files. Generate at least 32 random bytes for the archive-read credential and encode them as hex. Provision secrets through a trusted console or standard input.
4. Deploy the Worker with its checked-in Wrangler configuration and an HTTPS origin. Rate-limit namespace 340 must be available in the chosen Cloudflare account. Its edge limit is six uploads per network address per minute. The ledger admits up to 120 new report IDs per UTC day across the service. Each encrypted archive can contain up to 16 MiB.
5. Create the GitHub Environment `feedback-access`. Restrict deployments to branch `main` and protect changes to the retrieval workflow on that branch. Generate an X25519 team identity with `age-keygen` and pass its private output directly to `gh secret set FEEDBACK_AGE_IDENTITY --env feedback-access` on standard input. The public `age1…` recipient printed by `age-keygen` is safe to distribute. Maintainers use their GitHub accounts to open reports.
6. Set the repository variables `MEOWCAL_FEEDBACK_URL` (the HTTPS origin only) and `MEOWCAL_FEEDBACK_RECIPIENT` (the public recipient) before building the app. Set the Environment Secret `FEEDBACK_ARCHIVE_READ_TOKEN` to the Worker's archive-read credential. Environment approvals are available if the team wants a second maintainer to authorize each retrieval.

GitHub secret values cannot be read back. To rotate without exporting the old key, keep its Environment Secret, provision a second identity under a new secret name, and update the protected workflow to supply both identities to age before distributing the new public recipient. Older app versions continue to use the original recipient. Deleting its only private key makes those reports unreadable.

## Open a report

On Windows 11, sign in to GitHub CLI with an account that has write access to the repository. Use PowerShell 7 in a trusted checkout. The number is the GitHub issue number.

By default, the decrypted ZIP stays in memory. Use a private terminal to list its files.

```powershell
$report = .\scripts\open-feedback.ps1 184
try {
    $report.Zip.Entries | Select-Object FullName, Length
} finally {
    $report.Zip.Dispose()
}
```

To keep a decrypted copy, pass `-OutputDirectory` with a private folder. The script returns the path to `feedback-184.zip` and never overwrites an existing file. Delete the copy when you finish.

```powershell
.\scripts\open-feedback.ps1 184 -OutputDirectory C:\Private\Feedback
```

Treat the ZIP as untrusted. Keep filenames and contents out of public issues, logs and pull requests.

The script downloads a checksum-pinned age CLI, creates an in-memory temporary identity, and submits its public recipient to the workflow on `main`. The workflow checks the caller's current repository access, fetches ciphertext by issue number, and streams the decrypted ZIP directly into encryption for that recipient. Only the re-encrypted archive becomes a workflow artifact. The temporary identity expires with the script process, so if retrieval is interrupted, run the command again.

## Public reports (unreleased)

Deploy the v3 receiver before distributing a client that sends Markdown. V1
accepts an encrypted archive. V2 accepts reviewed plain text and an optional
archive. V3 publishes reviewed Markdown and the files the user marks public.

**Provision public storage.** Create the R2 bucket `meowcal-feedback-public-files`
and bind it as `PUBLIC_FILES` as shown in `wrangler.toml`. Keep direct public
access disabled on both buckets. Leave the public bucket without an expiration
rule. The Worker serves its objects through the public file route only after the
ledger confirms the linked issue and while public retention is active. Both
successful and missing-file responses use `Cache-Control: no-store`. A pending
receipt may temporarily leave an issue image unavailable until recovery. The scheduled
job deletes public objects from this bucket and ciphertext from `ARCHIVES`.

**Send a report.** Use `POST /v3/reports` with the v1 receipt headers, exact
content length and upload quotas. Start with a four-byte big-endian metadata
length (1–65,536 bytes), followed by that many bytes of UTF-8 JSON. Include
exactly these fields:

| Field | Value |
| --- | --- |
| `title` | 1–120 characters after trimming, without control characters |
| `description` | 1–10,000 characters of Markdown after trimming |
| `basic` | Boolean. If true, publish the app version and the Windows label from `X-App-Windows`, when valid. |
| `encrypted` | Client-reported count of private items, 0–64. Use zero only when there is no archive. |
| `files` | Up to eight public files, each with only `name`, `type` and integer byte `size`. |

Append the public file bytes in order, then the optional age archive (up to
16 MiB). Each public file can contain 1 byte to 10 MiB, up to 20 MiB combined.
Use a filename of 1–120 characters without control characters or Windows
filename separators and reserved punctuation. The names `.` and `..` are invalid.
PNG, JPEG, WebP and GIF files must match their declared image signature. Send
other files as `application/octet-stream`. The client re-encodes public images
to remove metadata. The receiver checks signatures and serves the supplied bytes.

Use `![label](attachment:0)` or `[label](attachment:0)` for the first public
file. The receiver expands the destination to an HTTPS URL. It lists files
outside inline images with their names and byte sizes. A protected retrieval
link gives the client-reported encrypted count. User and team mentions use a
fullwidth `＠` sign whenever the preceding character is not an ASCII letter or digit.
This also applies to code, link labels and URL paths such as `/@user`. If the
complete body exceeds 65,536 Unicode characters, the receiver returns HTTP 413 with
`{"error":"FEEDBACK_BODY_TOO_LONG"}` before writing any file.

Reuse the same report ID, metadata bytes and public file bytes for a retry.
The ledger records a digest and random file IDs. A changed draft needs a new
report ID. The first stored ciphertext remains available through protected retrieval.

**Remove a public file.** Copy the 32-character file ID following `/v1/files/`
from the issue link. Delete the object with that exact key in
`meowcal-feedback-public-files`. Remove the link from the issue. If an issue
is deleted, remove its public objects too. The origin returns 404 for a deleted
object. Browsers and image proxies can retain cached copies, and recipients can keep downloads.

Public uploads can contain harmful content and consume storage after an issue
closes. Before enabling v3, assign a maintainer to handle removal requests and
monitor bucket usage. At the daily cap, public uploads can add 2,400 MiB per
UTC day. If delivery stops after a partial upload, use the ledger's file IDs to
locate the objects. Confirm the issue and delivery state before removing them.

## Usage statistics (unreleased)

The receiver accepts opt-in usage summaries as daily counters
([ADR-0013](../../docs/adr/0013-runtime-diagnostics-and-opt-in-usage.md)). Deploy it before any
client sends. [`USAGE_SCHEMA.md`](USAGE_SCHEMA.md) defines the payload and
[`usage-schema.mjs`](usage-schema.mjs) is the validator the app mirrors.

**What it stores.** A second SQLite-backed Durable Object, `UsageCounters`, holds one counter row per
UTC reporting day and combination (acceptance day for schemas 1–3) of app version, architecture, source tag, target tag, Profile,
reader, routing origin, translation backend and fallback reason, with seven latency-bucket counts. A
schema 2 row also contributes one denominator count per measured session and
one count per affected session for each of six fixed error codes. The
[wire schema](USAGE_SCHEMA.md) lists them. A summary counts reported sessions, and the day totals count accepted summaries. Neither measures active
users. The body is discarded after validation, and the receiver application does not store IP addresses in its statistics tables or emit them in its own logs. The
rate limiter sees the address only to key its bucket. A random per-summary ID is kept for eight days so
that a retry after a lost response is not counted twice; it identifies no installation.

**Schema 3 (legacy).** This previous counting scope used a random monthly
installation code. The receiver stores period-scoped membership digests and
error-presence bits only until the period ends, retaining daily/monthly
aggregate installation totals separately. No identifiers appear in the
authenticated v3 export; older exports remain unchanged. The production
enablement and Store disclosure remain separate release gates. Every build sends only after the user's own answer. No personal, account or hardware identifiers, cross-service use, advertising, raw payload retention or live test uploads.

**Schema 4.** New builds no longer send a device identifier. Instead, a
per-summary contribution records the original UTC reporting day and local
first-report/error markers per day and month. Retry receipts are still random
per-summary IDs and the same request is deduplicated. V4 totals are estimates:
missing reports and clearing/reinstalling/reenabling the app may change them.
No device digests are created for v4. Treat old and new periods as distinct
measurement coverage; see the [wire contract](USAGE_SCHEMA.md#schema-4-identifier-free-estimated-installation-counts).
The privacy and Store release gates still apply.

**Schema 5.** Adds totals of subtitle lines translated, recovered by a retry and
missed, by reason, to each row, and counts the theme in use by the schema 4 first-report
markers. Two more tables hold these totals. The
[wire contract](USAGE_SCHEMA.md#schema-5-missed-subtitle-lines-and-the-theme) says what a line is.
Deploy the receiver before the first app release that sends schema 5: an older receiver
answers 404, and the app then retries daily for up to seven days.

**Limits.** `POST /v5/usage` (or `/v1` to `/v4` for the matching earlier schema) takes `application/json` with an exact `Content-Length` of 2 bytes to
64 KiB. The edge limit (`USAGE_LIMIT`) is three summaries per network address per minute and is
independent of `INTAKE_LIMIT`. A day accepts at most 5,000 summaries and 5,000 distinct counter keys; a
summary beyond either bound returns 429 and changes nothing. Invalid payloads return
`400 {"error":"USAGE_INVALID"}`. Schemas 1–3 use the day of acceptance; schemas 4 and 5 use the original UTC report day within a seven-day late window.

**Retention.** The recent combined counter tables keep the 13-month rolling window. Schema 3 to 5 submissions contribute to separate long-term aggregate archives with no summary or installation identifiers. Existing schema 1/2 data is not copied into that archive. The scheduled trigger, accepted summaries and exports delete expired recent counters, expired summary IDs, and expired daily/monthly membership keys; they do not delete archived aggregates or installation totals. Exports use the combined view for recent days and the schema 3 archive for old exports and schema 3/4 archives for older v4 exports, without double-counting. Document the coverage change when charting history and monitor archive storage growth.

**Export.** `GET /v5/usage/export/{YYYY-MM}` (v1–4 remain supported) returns that UTC month's days, with each day's accepted
summaries and counter rows. It needs `Authorization: Bearer <USAGE_EXPORT_TOKEN>`, separate from
`ARCHIVE_READ_TOKEN`; any other request gets 404. The Adoption Dashboard reads it from the
`feedback-access` Environment, so its secret `FEEDBACK_USAGE_EXPORT_TOKEN` carries the same access
restrictions as the archive credential. Rows with fewer than five sessions are the dashboard's to hide.

**Dashboard credential.** A hosted private dashboard gets its own credential for the same export
route. It opens no other route and works alongside `USAGE_EXPORT_TOKEN`.

1. In the dashboard's own server environment, generate 32 random bytes, encode them as 64 lowercase
   hex characters and store them there as a secret. The credential never leaves that environment.
2. Compute the SHA-256 digest of those 64 characters, without a newline, as lowercase hex.
3. Set the digest as the Worker variable `USAGE_DASHBOARD_TOKEN_SHA256`. The digest grants no access.

To revoke the credential, delete that variable. To rotate it, repeat the steps and replace the digest.

**Deploy steps.**

1. Pick an unused rate-limit namespace id in the Cloudflare account and replace the placeholder `341`
   for `USAGE_LIMIT` in `wrangler.toml`.
2. Generate at least 32 random bytes, hex encoded, and provision them as Worker secret
   `USAGE_EXPORT_TOKEN` through a trusted console or standard input. Add the same value as Environment
   secret `FEEDBACK_USAGE_EXPORT_TOKEN` in `feedback-access`.
3. Run `wrangler deploy --dry-run` in this directory. It must list `USAGE` and `USAGE_LIMIT`.
   The checked-in migration `v2` creates `UsageCounters`.
4. Verify synthetic requests, retry deduplication, rejection and export **only** in
   the disposable local Worker tests below. Use isolated storage and credentials.
   Never send test counts to production, including when testing a public binary.
5. After release approval, verify the deployed bindings and export authorization
   without writing sample data. The Worker setting `USAGE_RELEASE_VERSIONS` is
   a comma-separated list of exact public stable versions. An unset list rejects
   every summary with 503. Add a version only once it is public. Retain earlier
   authorized versions while their summaries are supported. Either route rejects
   the entire request if any row is unlisted. Public version claims cannot
   authenticate the binary or distinguish internal QA using an official installer.

**Client controls.** Leave uploads disabled for development, test, release
candidates and evaluation. A release profile by itself grants no authorization.
Only an approved official build may set all four compile-time values
`MEOWCAL_USAGE_ENABLED=1`, `MEOWCAL_USAGE_RELEASE_VERSION` (exact stable app version),
`MEOWCAL_USAGE_RELEASE_CHANNEL` (`direct`, `portable` or `store` matching the build)
and the HTTPS `MEOWCAL_FEEDBACK_URL`. Store additionally requires
`MEOWCAL_STORE_USAGE_DISCLOSED=1` after [disclosure](../../docs/STORE_DISTRIBUTION.md#partner-center-privacy-disclosure-for-usage-statistics).
Set `MEOWCAL_USAGE_DISABLED=1` before starting **any** internal QA run,
including tests of a public installer. Its presence overrides saved consent.
Tests must use an isolated profile and fresh process. Confirm the switch is disabled
before proceeding. CI, evaluation and automation markers also disable the worker.
Only completed sessions started after sharing is enabled in an eligible process can enter a
summary. Turning sharing off clears all eligibility, including any pending retry.

## Delivery and recovery

`POST /v1/reports` accepts binary age v1 data with a known content length, `Content-Type: application/octet-stream`, a random v4 UUID in `X-Report-Id`, a three-part release version in `X-App-Version`, an optional label such as `Windows 11 (build 26300)` in `X-App-Windows`, and a category in `X-Report-Type`. A confirmed delivery returns `{"issueNumber":184}`. Editing a draft creates a new ID. Retrying an unchanged draft keeps its ID and first accepted ciphertext.

The ledger reserves issuance before calling GitHub. If GitHub confirms rejection, the next user retry may create the issue. If GitHub might have accepted the request, the service keeps the reservation and looks up the fixed feedback reference on retry after 30 seconds. Only an issue authored by this GitHub App's bot account can complete recovery; the Worker reads the App's slug from GitHub to identify it. Search indexing delay can keep a report pending. If delivery remains uncertain, inspect the app's issue history and the ledger before clearing a reservation. A second create request could duplicate the report.

The private `GET /v1/issues/{number}/archive` route requires the archive-read bearer credential. Knowledge of the issue number or feedback reference alone does not authorize a download.

## Archive retention

The same scheduled check deletes public files and the private archive once
their linked issue has been closed for 30 days. Reopening before expiry resets
the clock. Reopening after expiry does not restore files. Public-only reports
use the same verified issue history. Old issue links can return 404.

For an unlinked report with public files, the first check is due one day after
upload. If creation was never attempted or GitHub definitively rejected it,
delete the public objects. Keep any private archive on its 30-day schedule.
If creation may have succeeded, first search for the issue. A verified match
links the report and applies the closure rule. An empty search keeps both
kinds of data and schedules another lookup in one day. If GitHub is unavailable,
defer the decision. The public issue and delivery receipt survive file expiry.

When GitHub answers HTTP 410 for a linked issue, the issue was deleted. The
sweep removes that report's public files and ciphertext at once. A transferred
or otherwise unresolvable issue keeps both and retries.

Deploy the scheduled trigger in the checked-in Wrangler configuration along with the Worker. It reviews up to eight due reports every five minutes. The cleanup job and the download route verify issue history with the existing GitHub App installation. If GitHub is unavailable, retry the download later. The service defers deletion until it can verify expiry. Each deferred review logs the report ID, issue number and error message. Observability stays disabled, so run `wrangler tail` to read them. The ledger migrates existing rows automatically and applies the same policy to older linked reports.

Unlinked private archives expire after 30 days when issue creation was never
attempted or was definitively rejected. Uncertain creation requires the same
lookup and daily retry. Issue edits and search indexing delays can prevent a
match. Use the delivery recovery procedure above for manual reconciliation.

Before testing or bundling the Worker, run `npm ci --ignore-scripts` at the repository root. The Worker uses the same Markdown parser as the app preview.

Run `node --test services/feedback/worker.test.mjs` from the repository root for the intake, usage, privacy, authorization, concurrency and retry tests. With Wrangler 4.165.0, `wrangler deploy --dry-run` from this directory verifies the bundle and binding declarations locally.

On Linux, run `npm ci --ignore-scripts` followed by `npm test` in this directory to also exercise the Worker in workerd. The test uses real local R2 and Durable Object bindings and substitutes a local response for GitHub. It checks v1 and v3 delivery, public downloads, authenticated archive retrieval, retention, the largest permitted v3 upload and usage counting with its export.

## Adoption Dashboard

Maintainers read the usage export, GitHub download counts and an optional Partner Center CSV through the [Adoption Dashboard](../../scripts/adoption-dashboard/README.md). It writes a private page outside the repository.
