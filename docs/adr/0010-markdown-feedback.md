# ADR-0010: Reviewed Markdown and public feedback files

**Date:** 2026-12-07

**Status:** Accepted

**Decision owners:** Meowcal Sub maintainers

## Context

A reporter can use a screenshot to show where a subtitle failed. Maintainers
also need private diagnostics that could reveal what the reporter watched.
One report can require both kinds of evidence.

## Decision

For v3, publish reviewed GitHub Markdown and let the reporter choose which
files are public. A pasted public screenshot can appear inside the issue.
Keep each encrypted attachment and diagnostic item in the client-encrypted
ZIP. Publish only their combined count and the protected retrieval link.

This supersedes the plain-text and public-image restrictions in
[ADR-0009](0009-public-feedback-preview.md). The access and expiry rules in
[ADR-0008](0008-encrypted-feedback.md) continue to apply to private evidence.

## Consequences

The receiver hosts public files because the GitHub issue-creation API accepts
text. A separate R2 bucket isolates public downloads from protected archives
and supports removal of an individual file. Staged files remain inaccessible
until the ledger confirms the linked issue. Reads stop when deletion is
recorded, even if object deletion must retry. The file route sends `no-store`
for both successful and missing-file responses. The scheduled sweep deletes public
files 30 days after verified issue closure. Reopening before expiry resets the
clock. When GitHub confirms that the linked issue was deleted, the sweep removes
the report's public files and ciphertext at once. Old issues can show broken images.

An unlinked public upload expires after one day if issue creation was never
attempted or was definitively rejected. If creation may have succeeded, the
receiver first searches for the issue. A match starts linked retention. An
empty result defers deletion and repeats the search daily. A GitHub outage
defers verification. Unlinked private archives retain their 30-day policy.
Anyone with a public URL can keep a copy. Operators handle removal requests.

V1 and v2 retain their original disclosure rules. Deploy the v3 receiver
before distributing a v3 client.
