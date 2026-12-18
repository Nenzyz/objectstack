---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/driver-sql': minor
'@objectstack/lint': minor
---

feat(data): `translatable` text fields: seeds, filters, search, sort and the lint (ADR-0169, slice 2)

Clause-②: no
Metadata-protocol: added

- **Seeds (D5).** A seed record may give a `translatable` field as a locale map `{ en: 'To do', 'uk-UA': 'Не розпочато' }`: the base data locale's entry fills the column, every other entry becomes a translation, written through the engine's own `$translations` key. A map naming an unsupported locale, or with no base entry, refuses the record by field. Under `mode: 'ignore'` a replay over a row that already exists inserts the translations the row has none of and never overwrites one; `upsert` / `update` re-assert each given translation and never delete one the record does not give. A row a person deleted (the landed-key ledger) gains nothing. Matching reads the base. Datasets scoped with `locale: [...]` keep loading as before.
- **Filter and search (D6).** A condition on a translatable field matches the reader's locale value or the column: `$eq`, `$in`, `$contains`, `$icontains`, `$startsWith`, `$endsWith`, `$like`, `$ilike` lower to `{ $or: [column condition, { id: { $in: <record ids of the store> } }] }`; `$ne`, `$nin` and `$notContains` are the `$not` of their positive twin; range and `$null` read the column. `$search` follows because it expands to `$icontains` first, and `count` / `aggregate` lower the same way. A reader who resolves to the base sees the filter unchanged and no store read happens. The store ids are read under the relation filter's cap (1000): a condition that matches more translations is refused `INVALID_FILTER`.
- **Sort (D6).** `DriverCapabilities.translatedSort` and `DriverOptions.translatedOrder`: on `driver-sql` (SQLite, PostgreSQL) an order on a translatable field orders by `COALESCE(<the locale's translation>, <column>)`, ties by `id`. A driver without the capability orders by the column and is sent no `translatedOrder`.
- **Lint (D1, D5).** One gating rule, `lintTranslatableFields`, on `os validate` / `os build` / `os lint`: `translatable-field-type`, `translatable-field-unique`, `translatable-field-key` (a seed `externalId` or an import `upsertKey`), `translatable-field-computed`, `translatable-field-internal`, `seed-locale-map-not-translatable`, `seed-locale-map-unsupported-locale`, `seed-locale-map-missing-base`; and two advisories, `translatable-field-inert` and `seed-locale-datasets-mergeable`. Each has an `os explain` entry.

`@objectstack/driver-sql` classifies `FieldSchema.translatable` as a presentation key (the column is unchanged).

Review fixes (G12-FR): the overlay and the translation removal read the store in batches of 500 ids; a delete never fails on, nor withdraws its recycle-bin entry for, its translations; `translatedSort` is declared on SQLite and PostgreSQL only; the runtime dispatcher serves `translations=all` on a record read and `Vary: Accept-Language`; an overlay row matches only its own organization's translation. `RecycleBinSnapshotRowSchema` carries an optional `translations` array and `HookQuery` accepts `translations` (slice 1).
