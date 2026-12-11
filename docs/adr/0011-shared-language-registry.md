# ADR-0011: Shared language capability registry in Core

**Date:** 2026-12-11  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** [ADR-0004](0004-versioned-meowcal-core.md),
[ADR-0012](0012-downloadable-ocr-recognizer-packs.md), issue #474,
[plan](../plans/2026-12-11-multilingual-ocr-modernization.md)

## Context

HY-MT1.5 translates 38 languages and variants. Sub 1 offers 8, as both source
and target, from a list copied into its TypeScript, its session validation and
its prompt labels. Sub 2 keeps another copy with different codes. Three
separate questions are answered from these copies:

- Can HY-MT translate into this language?
- Which reader can recognize subtitles in this language?
- Which Windows OCR capability may the elevated installer add?

The UI language already has its own setting and is not part of this decision.
Session validation accepts only tags on the fixed list, so a translation target
that is not on it is refused even though translation needs no reader. The
prompt label is keyed on the primary subtag, so Simplified and Traditional
Chinese targets send the same prompt.

## Decision

Core owns one language catalog, embedded like the engine manifest and served
through one additive API 1 read.

- **Data.** `core/config/language-registry.v1.json` lists each language once:
  canonical BCP-47 tag, accepted aliases (values that released apps store, such
  as `zh-CN`, `en-US`, and Sub 2's `zh` / `zht`), the HY-MT model-card code
  where it differs (for example `tl` for Filipino, `fil` here), script, writing
  direction, HY-MT prompt names in Chinese and English, whether HY-MT
  translates it, and an ordered list of readers. A reader is the embedded
  recognizer, a recognizer pack id ([ADR-0012](0012-downloadable-ocr-recognizer-packs.md)),
  or a Windows OCR tag.
- **Shipping mappings first.** The first registry reproduces today's behavior
  exactly: the eight current languages with their current readers, including
  Korean → Windows OCR. Each reader entry is marked `shipping` (existing
  behavior) or `admitted` (passed the multilingual OCR gate). A new reader
  replaces a shipping default only with recorded gate evidence.
- **API.** Core advertises `languageCatalog` and answers `languages {}` with
  the registry and, from ADR-0012, each pack's metadata and installed state.
  That reply is the only owner of pack state; clients read it again after any
  pack action. Installed Windows OCR tags stay in the existing `ocrLanguages`.
  Sub 1 and Sub 2 pin an exact Core version, so neither keeps a fallback list
  for older Cores.
- **Boundaries.** The registry states facts. Clients keep policy, as ADR-0004
  requires: prompt templates, output acceptance, which languages to show, and
  reader choice. Each check uses its own fact:
  - a translation target must have `translation: true`;
  - a subtitle source must have at least one `shipping` or `admitted` reader;
  - the Windows OCR installer keeps its own allowlist of capability arguments,
    because it builds an elevated command. It is not derived from the catalog.
- **Identity.** Clients compare languages by canonical tag after alias
  resolution: in the same-language guard, in Swap, and in settings. Swap is
  disabled with an explanation when the target has no reader as a source.
  Reader availability resolves through the reader's own Windows tag, not the
  subtitle tag.
- **Display names.** The interface shows names from `Intl.DisplayNames` in the
  UI language and searches by those names, the English name, the endonym and
  the tag. The registry's English name is the fallback.
- **Compatibility.** Stored settings are never rewritten. Clients resolve a
  stored value through the alias table when they read it.

## Consequences

- One edit adds a language for both apps, through a Core release and the
  consumer pins.
- Prompt labels come from full tags, which fixes the Traditional Chinese label
  and covers Cantonese and the other variants.
- A Core release is required to change a language fact, as for model and
  runtime facts today. A Core candidate is measured first; the release that
  consumers pin contains only mappings with recorded evidence.
- Sub 2 gains the same facts without porting Sub 1 code. It keeps its own
  subtitle-provider code mappings.

## Alternatives considered

- **A shared JSON in each app repository.** Two copies drift, and neither
  knows which packs Core has installed.
- **A Rust constant read through the linked Core crate.** Sub 1 links Core by
  path for protocol types, but the running Core is a pinned release that can
  differ from the linked commit. Sub 2 is Python.
- **Separate `languages` and `ocrPacks` replies.** Both would report installed
  packs and could disagree after an install or repair.
- **Moving prompt policy into Core.** ADR-0004 assigns prompts and output
  acceptance to clients. The registry carries the names prompts need.

## Verification and follow-up

- Core tests check that tags are unique, every alias resolves to one tag, every
  reader names a known pack or Windows tag, and every HY-MT model-card code maps
  to exactly one tag.
- Sub 1 takes its lists from the registry and still offers the same 8
  languages with the same readers under Automatic and Compatibility (plan item
  M3). An Indonesian target works with no Indonesian Windows reader once
  targets open (M4); an unknown Windows capability is still refused before
  elevation.
- Plan item M17 adopts the registry in Sub 2.
