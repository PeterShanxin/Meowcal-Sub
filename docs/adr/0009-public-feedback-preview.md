# ADR-0009: Public feedback preview and encrypted evidence

**Status:** Superseded by [ADR-0010](0010-markdown-feedback.md)

**Date:** 2026-12-02

## Context

A public issue that contains only a receipt cannot be triaged without opening
its private archive. App feedback should support the same public discussion as
direct GitHub reports without exposing captured screen content.

## Decision

Review a title and description before posting them publicly. Basic diagnostics
are opt-in and limited to the app version and the Windows label. Treat user
prose as plain text in GitHub. Never place selected session diagnostics, OCR,
screenshots or filenames in the issue. Encrypt them on the device and reuse
the archive retention and maintainer access from
[ADR-0008](0008-encrypted-feedback.md). The issue links to protected retrieval,
not a publicly downloadable file. GitHub's documented issue-creation API does
not accept binary attachments. Earlier reports and the v1 endpoint stay
private; no existing prose is republished.

## Consequences

The receiver needs the new endpoint before distributing a new client, and
reports without selectable evidence can be posted without an archive.
Review the exact public text before posting because an open issue can be
copied outside GitHub. Public text and encrypted attachments have separate
retention expectations.
