# ADR-0010: Reviewed Markdown and public feedback files

**Date:** 2026-12-07

**Status:** Proposed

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
text. A separate R2 bucket lets public links survive private archive expiry
and lets maintainers remove an individual public file. Anyone with its URL
can download and copy it. Operators own storage growth and removal requests.

V1 and v2 retain their original disclosure rules. Deploy the v3 receiver
before distributing a v3 client.
