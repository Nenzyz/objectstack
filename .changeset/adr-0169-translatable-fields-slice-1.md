---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/rest': minor
'@objectstack/runtime': minor
'@objectstack/plugin-audit': patch
'@objectstack/cli': patch
---

feat(data): `translatable` text fields: record data is served in the reader's locale (ADR-0169, slice 1: the engine)

Clause-②: no
Metadata-protocol: added

A `text` or `textarea` field may declare `translatable: true`. Its column keeps the stack's base data locale (`i18n.sourceLocale`, else `i18n.defaultLocale`); every other supported locale's value lives in the new engine-owned `sys_record_translation` store. Every `find` / `findOne` then serves the reader's locale (`ExecutionContext.locale`): the exact supported tag, else the first supported tag of the same language (`uk` reads a `uk-UA` translation), else the column. Because `$expand`, the refused-reference name read, record titles, `record:path` labels and board lanes all read through `find`, every surface that shows a looked-up value follows with no renderer change.

- **Read.** One batched store read per page of rows, and none for an object without a translatable field or a reader who resolves to the base. `translations: 'all'` on the engine query (`?translations=all` on `GET /data/:object` and `GET /data/:object/:id`) adds the reserved row key `$translations: { <field>: { <locale>: <value> } }`, cut back to the fields the caller may read. Data reads answer `Vary: Accept-Language`.
- **Write.** A string value from a writer in the base locale writes the column; from a writer in a translated locale it writes that locale's translation (and the column too on an insert, or when the stored column is empty). The reserved `$translations` key writes explicit locales (`null` deletes one); an unsupported locale is refused by name. The engine's own pre-write reads (the validator's stored-row read, the assignment evaluator, stored `expression` fields) read the base value, so a served translation is never written back into the column.
- **Lifecycle.** A translation carries its record's organization, is deleted with the record, rides in the recycle-bin snapshot and is restored with it.
- **Seeds, filters, sort, search and the lint of the key** arrive with slice 2; until then a `translatable` field's seed values and filters are the column's.

New exports from `@objectstack/spec/data`: `FieldSchema.translatable`, `RECORD_TRANSLATION_OBJECT`, `RECORD_TRANSLATION_FIELDS`, `RECORD_TRANSLATIONS_ROW_KEY`, `RECORD_BASE_VALUES_CONTEXT_KEY`, `RecordTranslationEntrySchema`, `RecordTranslationsMapSchema`, `baseDataLocale`, `resolveDataLocale`. `ObjectQL#setRecordDataLocales(i18n)` tells the engine the stack's locales: `AppPlugin` calls it from the stack's declared `i18n` (when it declares supported locales); a stack that never does keeps every field on its column.
