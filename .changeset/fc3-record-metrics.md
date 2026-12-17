---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/plugin-detail': minor
'@object-ui/cli': minor
---

feat(record-page): `record:metrics`, a row of figure tiles about this record (ADR-0168 D5)

Clause-②: yes (widening)
Metadata-protocol: added

- New record-page block `record:metrics`: 1 to 6 tiles `{ label, value, format?, color?, icon?, description? }`. `value` is `{ field }` (a field or a one-hop path of the record), `{ aggregate, object, field?, relationshipField, relationshipValueField?, filter? }` (rows tied to the record exactly as `record:related_list` ties them), or `{ daysSince }` (whole days from a date field, or a min/max aggregate, to today in the reader's time zone). `format`: number, currency, percent, date, days; `color`: neutral, info, success, warning, danger (an accent; the value text carries the meaning).
- Reads: one aggregate per aggregate tile, all started together, through the same aggregate read `element:number` uses (now one shared `readAggregate` in `@object-ui/components`; the server aggregate path is unchanged, and in its `find()` fallback a null or empty value is now skipped rather than counted as 0, and a min/max of a date field returns the date string). A tile whose object or field the reader may not read, or whose read the server refuses, draws the no-access state; any other failed read draws an error state; neither draws 0.
- Lint: `page-metrics-not-record-page`, `page-metrics-object-unknown`, `page-metrics-field-unknown`, `page-metrics-relationship-invalid`, `page-metrics-aggregate-field-required`, `page-metrics-too-many-tiles`.

Pages that do not use `record:metrics` are unchanged.
