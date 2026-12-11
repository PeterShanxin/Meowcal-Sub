# ADR-0011: Shared language capability registry in Core

**Date:** 2026-12-11  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** [ADR-0004](0004-versioned-meowcal-core.md),
[ADR-0012](0012-downloadable-ocr-recognizer-packs.md), issue #474,
[plan](../plans/2026-12-11-multilingual-ocr-modernization.md)

## Context

HY-MT1.5 translates 38 languages and variants. Sub 1 offers 8, as both source
and target. The list is copied in Sub 1's TypeScript, its Rust validation, its
prompt labels and its Windows OCR allowlist, and again in Sub 2 with different
codes. One list answers three different questions:

- Can HY-MT translate into this language?
- Can a reader on this PC recognize subtitles in this language?
- What language is the app's own interface in?

Because the answers share one list, a translation target that needs no OCR is
rejected unless Windows OCR can read it, and a label keyed on the primary
subtag sends the same prompt for Simplified and Traditional Chinese.

## Decision

Core owns one language capability registry, embedded like the engine manifest
and served through an additive API 1 method.

- **Data.** `core/config/language-registry.v1.json` lists each language once:
  canonical BCP-47 tag, accepted aliases (the values stored by released apps,
  such as `zh-CN` and `en-US`), script, writing direction, the HY-MT prompt
  names in Chinese and English, whether HY-MT translates it, and an ordered list
  of readers that can recognize it. A reader is the embedded recognizer, a
  recognizer pack ([ADR-0012](0012-downloadable-ocr-recognizer-packs.md)), or a
  Windows OCR tag. Each reader entry carries the evidence status that admits
  it.
- **API.** Core advertises `languageRegistry` and answers `languages {}` with
  the registry plus live availability: installed packs and installed Windows
  OCR tags. Both apps read it after `hello`. Sub 1 and Sub 2 pin an exact Core
  version, so neither keeps a fallback list for older Cores.
- **Boundaries.** The registry states facts. Clients keep policy, as ADR-0004
  requires: prompt templates, output acceptance, which languages to show, and
  routing. A language is a translation target when HY-MT translates it. It is a
  subtitle source when at least one admitted reader exists, whether or not it
  is installed yet.
- **Display names.** The interface shows names from `Intl.DisplayNames` in the
  UI language and searches by those names, the English name, the endonym and
  the tag. The registry's English name is the fallback. UI languages stay
  English and Simplified Chinese, stored apart from subtitle languages.
- **Compatibility.** Stored settings are never rewritten. Clients normalize a
  stored value through the alias table when they read it.

## Consequences

- One edit adds a language for both apps, through a Core release and the
  consumer pins.
- Prompt labels come from full tags, which fixes the Traditional Chinese label
  and covers Cantonese and the other variants.
- A Core release is now required to change a language fact. That matches how
  model and runtime facts already ship.
- Sub 2 gains the same facts without porting Sub 1 code, and its `zh` / `zht`
  codes become aliases.

## Alternatives considered

- **A shared JSON in each app repository.** Two copies drift, and neither
  knows which packs Core has installed.
- **A Rust constant read through the linked Core crate.** Sub 1 links Core by
  path for protocol types, but the running Core is a pinned release that can
  differ from the linked commit. Sub 2 is Python.
- **Moving prompt policy into Core.** ADR-0004 assigns prompts and output
  acceptance to clients. The registry carries the names the prompts need and
  nothing more.

## Verification and follow-up

- Core tests check that every tag is unique, every alias resolves to one tag,
  and every reader names a known engine, pack or Windows tag.
- Sub 1 replaces its hard-coded lists and still offers the same 8 languages
  before any language is added (plan item M3).
- Plan items M4 and M17 add the remaining languages to Sub 1 and adopt the
  registry in Sub 2.
