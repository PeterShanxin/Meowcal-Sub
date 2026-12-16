# ADR-0014: Session name table instead of a context prompt

**Date:** 2026-12-16  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** #243, #592, ADR-0001

## Context

**Keep names consistent** used to send the previous lines with each line. With
HY-MT1.5 that made the model repeat an earlier line's translation (#243), and
#592 turned the setting off and greyed out the switch. The goal behind it still
stands: a character's name should come out the same way for a whole session.

The evaluation behind this record used synthetic lines and real subtitles from
four shows not used while writing the rules (Chinese anime, a Traditional
Chinese web series, an English drama):

- Rules alone found 71 of 79 names in the synthetic set with 2 false hits, and
  28 of 58 in an unseen Traditional Chinese series with Western-style
  transliterated names. Ordinary sentences such as 「成都的人说这个很好吃」 did
  not produce names.
- Asking the same local model to judge names found 45 of 79 and was dropped.
- A small cloud model found 56 of 58 on the unseen series and 79 of 79 on the
  synthetic set, at about US$0.01 per 400 lines.
- Giving HY-MT the agreed rendering as a glossary pair kept names consistent
  without the repeated-line failure, because no earlier line enters the prompt.

## Decision

- A session name table replaces the context prompt. Rules and word lists in
  `src-tauri/src/names/` (no new dependencies) find people, places,
  organizations and named things for Chinese and English pairs.
- Each accepted name is translated once inside a carrier sentence such as
  「我叫X。」 or "My name is X.", outside the live line's deadline, and the
  rendering is read back. Prompts carry only `X 翻译成 Y` pairs for names in
  the current line, in HY-MT's terminology template.
- The table lives in memory for one translation session and never reaches disk
  or another session.
- The setting moves to a new `keepNames` key, on by default, so the forced-off
  value that #592 saved does not carry over.
- Cloud detection is optional and off by default. It uses an OpenAI-compatible
  endpoint and the user's own key, which is stored in the Windows Credential
  Manager and never in the settings file. Meowcal Sub ships no key. A custom
  endpoint must use HTTPS unless it is on this computer. A detected name joins
  the table only if it appears in the lines that were sent, and rendering and
  translation stay on the local engine.

## Consequences

- Names stay consistent without earlier lines in the prompt, so the replay guard
  becomes a backstop rather than the main defence.
- Rendering adds at most three short local requests per quiet window, after the
  newest line has been sent.
- The rules miss about half the names in shows with unusual transliteration.
  Cloud detection covers that for users who choose it, and sends their subtitle
  lines to the provider they chose.
- About 0.9 MB of word lists are compiled into the app under MIT and SCOWL
  terms (see `LICENSE-NOTICE.md`).

## Alternatives considered

- **Keep the context prompt with stronger replay checks:** the failure comes
  from earlier lines being in the prompt, so checks only hide it.
- **A second local model as the judge:** the shipped model could not tell names
  from ordinary words, and a second model adds download size and memory.
- **Cloud translation as the main path:** better on unusual names, but it
  would make the app depend on a network service.
- **A shared free key or quota:** adds abuse handling and cost; reconsider only
  if usage statistics show demand.

## Verification and follow-up

- Unit tests cover detection, carriers, the table, the render worker, request
  wording, settings migration and the prompt template.
  `scripts/linux-app-tests.rs` also runs the name rules on Linux.
- The settings screen for cloud detection follows in a separate change.
