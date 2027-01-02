# ADR-0013: Runtime Diagnostics and opt-in usage statistics

**Date:** 2026-12-11  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** [ADR-0008](0008-encrypted-feedback.md),
[ADR-0010](0010-markdown-feedback.md),
[ADR-0012](0012-downloadable-ocr-recognizer-packs.md), issue #341,
[plan](../plans/2026-12-11-multilingual-ocr-modernization.md)

## Context

Neither app sends telemetry. The public documents promise that capture,
recognition and translation stay on the PC and list every network use.

More languages and readers make the actual runtime harder to infer from a bug
report: the profile, the reader Automatic chose, the pack, the translation
backend and any fallback. Feedback today encrypts only stage timings. Choosing
which readers and packs to build next needs usage data that does not exist.

## Decision

### Runtime Diagnostics

A **Runtime Diagnostics** record describes one translation session with codes
and numbers only:

- app and Core versions, distribution channel, architecture, Windows build;
- Profile (Automatic, Compatibility or Custom) and the origin of that choice:
  `user`, `default` or `unknown` (settings saved before this record existed);
- requested and actual OCR reader, pack id and version, and whether Automatic
  or an explicit choice selected it;
- source and target registry tags;
- translation backend (CPU, GPU, NPU), model id, and why Automatic chose it;
- fallback reason codes and support-code error counts;
- recognition, translation and end-to-end latency, and session duration.

It never contains subtitle or OCR text, translations, images, window titles,
file paths, account names or machine identifiers. The field for the user's
Profile must not reuse the build-profile label in `app_logging`.

The app keeps the records of recent sessions beside its session logs, deleted
with the same seven-day retention. When logging is **Off**, it keeps the
current session's record in memory only.

### Feedback

A feedback report includes the latest session's record in the encrypted ZIP,
inside `diagnostics.json`. The app validates the record before encryption,
because the receiver cannot read the ZIP. The preview lists every field in
plain words, and the reporter can remove it. Nothing from the record enters
the public issue. ADR-0008 and ADR-0010 otherwise apply unchanged.

### Usage statistics

Usage statistics are **off until the user turns them on**.

- **Asking.** Setup asks once, on its final step. Existing users see one
  dismissible card on Home after the upgrade. The amendment of 2027-01-01 on
  asking below says who sees which. Settings → Privacy holds the
  switch at all times. The request is short and sincere: a small project that
  improves by knowing which languages and readers people actually use, with no
  subtitles, screenshots or personal data. A "See exactly what is sent" link
  opens a dialog that lists every field and shows the pending summary exactly
  as it would be sent.
- **What is sent.** A small summary, not the Runtime Diagnostics record:
  reported-session counts by app version, architecture, source and target tag,
  Profile, actual reader, routing origin, translation backend and fallback
  reason, plus end-to-end latency counts in fixed buckets. Other fields of the
  record stay in feedback. A field is added only when a named product decision
  needs it, with a new schema version.
- **Amendment, 2026-12-12 (#491).** To prioritize reliability fixes, schema 2
  adds counts of sessions affected by six fixed in-session error codes from
  feedback diagnostics. Count each code once per affected session and divide
  only by schema 2 sessions. Exclude free text, paths, raw errors and request
  bodies. The [schema](../../services/feedback/USAGE_SCHEMA.md) lists the codes.
- **On and off.** Count only completed sessions started during the current
  period of consent in a separately authorized stable release. Exclude tests,
  internal QA, candidates, development and evaluation runs. Turning the switch
  off cancels pending sends and clears eligibility. Feedback records remain
  local for seven days. Enabling again never backfills older records.
- **Amendment, 2026-12-22 (#567).** Logging and sharing are independent. A
  session completed while logging is **Off** counts from the same measurements,
  but its record stays in memory. No session record, summary or per-session key
  reaches the disk; only the consent, the last attempt and the random ID of a
  pending summary do. Closing the app discards unsent counts. The statistics
  therefore undercount users who turn logging Off.
- **Downloads.** An install command can use a cache, fetch several artifacts
  or retry. It cannot measure download attempts. A future schema would need
  a Core event for each actual uncached transfer started after consent, a
  fixed artifact category and one terminal result (success, failure or
  cancellation). Define retry grouping and count only these measured attempts
  in the denominator. Keep URLs and raw responses out. Earlier installs,
  including first setup before consent, cannot be reconstructed.
- **Sending.** At most once a day, without an installation identifier. The
  schema is versioned and owned by the receiver in `services/feedback`.
- **Receiving.** The receiver validates the schema, adds the counts to daily
  counters keyed by the day it accepted the summary, and discards the payload.
  It stores no IP address and no raw payload, and keeps counters for 13
  months. Counters measure reported sessions and accepted summaries, not
  active users.
- **Disclosure.** The README, the usage guides, the product site, the Store
  listing and the Partner Center privacy disclosure change in the same pull
  request that ships the upload. A Store release enables upload only after the
  Partner Center disclosure is updated.

### Historical candidate: monthly installation counts (legacy schema 3)

A usage-heavy installation must not dominate the reliability picture. The
candidate default-on scope sends a locally generated random v4 UUID for the
current UTC calendar month, never a hardware identifier. For an unchosen
profile or an existing enabled participant, a rendered one-time notice
enables the new scope; only after the notice is visible may new session data
be enrolled. A recorded off choice, including an old dismissed invitation,
is never overridden. A profile recorded off before the new policy may see one
optional Home invitation, only after the invitation renders; seeing, ignoring
or dismissing it never enables reporting. A new explicit off choice marks the
invitation handled. A default-on notice and the optional invitation have
separate native callbacks. The latter is not shown until the matching Home UI
is ready. Settings retains a clear switch and a readable disclosure.

The receiver separates daily and monthly period-scoped hashes and records only
membership and six error-presence bits per period, not per-installation language,
timing or session histories. Each installation contributes at most once to each
period and each problem. Only aggregates are exported; expired counting keys
are removed, while schema 3 aggregate totals are retained long term. A separate schema 3-only aggregate archive preserves the legacy 13-month promise for schema 1/2 submissions. Recent exports use the combined counters; older exports use only the archived schema 3 aggregates. No identifier is archived. A retry retains its original body; a summary accepted
in a different month than its token contributes only session counts. Older
schema 1/2 data cannot be retrospectively deduplicated. Reinstallation,
different app profiles, and withdrawing then re-enabling can yield new codes.
These are active reporting installations, not unique people or true launch DAU.

The default-on candidate is conditional on a documented audience-measurement
exemption review in the release territories and accurate updated privacy
disclosure; use no tracked profile, third-party analytics, advertising,
cross-service correlation or stored IP addresses. Do not enable a release
where affirmative consent is required. If the exemption cannot be established
for the distribution scope, retain opt-in collection. Existing Store upload
and exact-version authorization gates remain in place; a UI prototype is
not production authorization.

### Amendment, 2027-01-01 (#759): identifier-free installation estimates (schema 4)

Peter chose to remove the monthly random installation identifier from both
distribution channels. The next release sends only an original UTC report day
and local first-report/error markers per day and month, together with the
existing bounded session rows and a random one-time summary receipt ID.
No new installation code is generated, transmitted or retained. A new explicit
wire schema preserves the ability to read earlier schemas and historical data.
The server stores aggregate period totals without a device key. Legacy v3
membership digests retain their existing expiry; this change does not rewrite
historical server data.

Read the old local ledger without changing consent or notice state; discard
obsolete identifier/pending data before preparing any request. Internal exact-body tests verify that preparing a preview
does not spend a marker; the UI no longer offers a raw summary. All first-report/error markers are durably reserved
before sending, and retries reuse the exact original summary and date. A
missing first contribution can cause under-counts, and clearing local state
or re-enabling can cause over-counts. The dashboard must mark estimates and
omit error shares with invalid denominators. This changes measurement scope,
not the user's choice or the release's consent/disclosure gate. No old data
is reconstructed or newly backfilled.

### Amendment, 2027-01-01 (#759): an explicit answer, and one last question

The default-on scope above was never released and is withdrawn. One rule holds in
every region and distribution channel: sharing is off until the user turns it on.

- **Setup** ends with a question and two answers of equal size, **Sure** and
  **No thanks**. Both finish Setup. The details are one click away
  before the choice. Closing the window records no answer.
- **Home** asks once more when this version has no answer and sharing is off: after
  Setup was closed without one, after an upgrade of a profile that was never asked,
  and for a profile that an earlier version recorded as off. The card counts as
  shown when it can be read. Ignoring or dismissing it leaves sharing off, and no
  later version asks again.
- **An answer in this version is final**, also one given in Settings.
- **Sharing from an earlier version** continues in the scope that was agreed to
  (schema 2). Only turning sharing on in this version covers the schema 4 fields.

This gives up the larger sample of a default-on release. Whoever reads the counts
treats them as direction, as before.

### Amendment, 2027-01-02 (#568): missed lines and the theme (schema 5)

An error code says that a session had a problem, not how many lines the viewer
lost. It marks sessions whose retry succeeded, and misses lines that were skipped
because translation fell behind. Two decisions need more: which cause of missed
lines to fix first, and whether the default theme suits users.

- **Lines.** Each session row adds the lines to translate, those recovered by a retry, those
  missed by four fixed reasons, and the sessions with a missed line. A line counts
  once, by its last outcome. Lines cancelled by stopping, and sessions that translate
  all text, are left out. Text that recognition never read stays unknown, so the
  result is a share of recognized lines.
- **Theme.** The summary names one of three families and how it came to be used.
- **Scope.** Only an answer in a version that describes these fields covers them:
  turning sharing on, or **Agree** on the line that Home shows to earlier participants.
  0.20.1 promised them that their scope would not grow by itself. Until they answer, the
  line stays, blocks nothing, and they keep the scope they agreed to. Its details name
  both additions and their purpose, state the rule below, and can turn sharing off.
- **Limits.** Both are counts or fixed codes. They hold no text, time of a line or
  identifier, and stay out of feedback reports. Counting never delays a translation.

### Amendment, 2027-01-02 (#568): later changes are announced

Asking again for every added count leaves old and new scopes mixed for months. From the
version that ships schema 5, its texts say that later changes to the anonymous statistics
are announced. Everyone who turns sharing on or agrees in it accepts that, and the
ledger records it as terms 1. Answers from earlier versions have no terms.

- **Announce first.** A later version shows a participant with terms the same line on
  Home, without an **Agree** button. It sends the new fields only after that line could
  be read, and the details next to it can turn sharing off.
- **Limits.** This covers anonymous counts, times and settings with a named purpose.
  Subtitle or recognized text, screenshots, video titles, and any user, account, device
  or installation identifier need separate consent, whatever the terms.
- **Without terms,** a participant is asked to agree first and is never only notified.

This replaces the last point of the 2027-01-01 amendment on asking, for answers given
under these terms.

### Adoption Dashboard

A maintainer tool builds a private dashboard from the receiver's daily
counters, GitHub release download counts and an optional Partner Center
export. It shows each source separately and never adds Store and GitHub counts
together. It removes cells with fewer than five sessions from both the visible
tables and the page's embedded data. Exports and the generated page stay out
of the repository.

## Consequences

- Bug reports carry the environment that actually ran, so maintainers can
  reproduce without asking.
- Usage data covers only users who opt in, so it is biased toward engaged
  users. Decisions read it as direction, not as totals.
- The "no telemetry" statement becomes "no telemetry unless you turn on usage
  statistics". Every public copy of the promise changes together.
- The receiver gains a second route with its own rate limits and abuse
  handling.

## Alternatives considered

- **Local data and feedback attachments only.** Keeps the promise unchanged
  but gives no picture of normal use, only of failures.
- **On by default with an off switch.** Breaks the published promise and needs
  Store re-review; the maintainer rejected it.
- **Upload the full Runtime Diagnostics record.** More than the reader and
  language decisions need; detailed fields already reach maintainers through
  reviewed feedback.
- **A third-party analytics SDK.** Adds a vendor and a dependency, with data
  handling outside this project's control.
- **A per-installation identifier.** Would count unique users but makes every
  payload linkable.

## Verification and follow-up

- Sub 1 tests: the record has no free-text field; the ZIP, the public issue
  and the usage request are each inspected; feedback includes the record only
  when kept in the preview; nothing is sent while off, and turning it off
  cancels a pending send but keeps local records; each record is counted once
  across a restart; internal exact-body checks match the request body; logging
  Off leaves no record on disk; saved records expire.
- Receiver tests: invalid payload rejected; counts added by acceptance day; no
  payload or IP address stored; unequal summaries, delayed delivery and a lost
  response handled.
- Plan items M13 to M16 implement the record, the receiver route, the consent
  flow and the dashboard. M17 brings the record to Sub 2.
