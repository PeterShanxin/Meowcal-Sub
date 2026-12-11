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

### One record

A **Runtime Diagnostics** record describes one translation session with codes
and numbers only:

- app and Core versions, distribution channel, architecture, Windows build;
- Profile (Automatic, Compatibility or Custom) and whether the user chose it or
  it is the default;
- requested and actual OCR engine, recognizer pack id and version, and whether
  Automatic routing or an explicit choice selected it;
- source and target registry tags;
- translation backend (CPU, GPU, NPU) and model id, and why Automatic chose it;
- fallback reason codes and support-code error counts;
- counts and p50 / p95 timings for recognition, translation and end-to-end
  latency, and session duration in coarse buckets.

It never contains subtitle or OCR text, translations, images, window titles,
file paths, account names or machine identifiers. The schema is versioned and
owned by the feedback receiver in `services/feedback`, which validates
everything it accepts. Sub 1 implements it first; Sub 2 adopts the same schema.
The field name for the user's Profile must not reuse the build-profile label in
`app_logging`.

### Local use

The app keeps the records of recent sessions beside its session logs, with the
same seven-day retention. When logging is **Off**, it keeps the current
session's record in memory only.

### Feedback

A feedback report includes the latest session's record in the encrypted ZIP,
inside `diagnostics.json`. The preview lists every field in plain words before
sending, and the reporter can remove it. Nothing about the record enters the
public issue. ADR-0008 and ADR-0010 otherwise apply unchanged.

### Usage statistics

Usage statistics are **off until the user turns them on**.

- **Asking.** Setup asks once, on its final step. Existing users see one
  dismissible card on Home after the upgrade. Settings → Privacy holds the
  switch at all times. The request is short and sincere: a small project that
  improves through knowing which languages and readers people actually use,
  with no subtitles, screenshots or personal data. A "See exactly what is sent"
  link opens a dialog that lists every field and shows the user's own latest
  record as it would be sent.
- **Sending.** At most once a day, the app sends a summary of the sessions
  completed since the last send to a separate receiver route. The payload has
  no installation identifier. Turning the switch off stops sending and deletes
  the unsent summary.
- **Receiving.** The receiver validates the schema, adds the payload to daily
  counters, and discards it. It stores no IP address and no raw payload.
  Counters are kept for 13 months.
- **Disclosure.** The README, the usage guides, the product site, the Store
  listing and the Partner Center privacy disclosure change in the same pull
  request that ships the upload.

### Adoption Dashboard

A maintainer tool builds a private dashboard from the receiver's daily
counters, GitHub release download counts and an optional Partner Center
export. It shows each source separately and never adds Store and GitHub counts
together. It hides any cell with fewer than five sessions. Exports and the
generated page stay out of the repository.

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
- **On by default with an off switch.** Breaks the published promise and
  would need Store re-review; the maintainer rejected it.
- **A third-party analytics SDK.** Adds a vendor and a dependency, and its
  data handling is outside this project's control.
- **A per-installation identifier.** Would count unique users but makes every
  payload linkable. A once-a-day send gives daily active counts without it.

## Verification and follow-up

- Tests prove that the record contains no free text, that feedback includes it
  only when kept in the preview, and that the upload never runs while the
  switch is off.
- The receiver has a schema test and a test that no payload or IP address is
  stored.
- Plan items M13 to M16 implement the record, the receiver route, the consent
  flow and the dashboard. M17 brings the record to Sub 2.
