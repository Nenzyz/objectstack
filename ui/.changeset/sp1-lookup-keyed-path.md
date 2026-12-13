---
"@object-ui/plugin-detail": minor
"@object-ui/core": minor
"@object-ui/types": minor
"@object-ui/i18n": patch
---

Clause-②: no
Metadata-protocol: semantic

`record:path` over a lookup (ADR-0160 S1). With `stageKey`, the path resolves the listed keys to the organization's stage records with one read (`resolveKeyedRows` in `@object-ui/core`), draws them in authored order named by the records, paints `color`, shares a slot with non-terminal `alternativeOf` stages, draws a record outside the set honestly, shows an unconfigured key disabled ("stage not configured"), and writes the resolved id on `allowStageChange`. A `select` path is unchanged.
