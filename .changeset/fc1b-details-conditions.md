---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/react': minor
'@object-ui/plugin-detail': minor
---

feat(record-page): conditions on `record:details` sections and entries, and inline edit that honours the object's field rules (ADR-0168 D8)

Clause-②: yes (widening)
Metadata-protocol: semantic

An enumerated `record:details` section takes `visibleWhen`; an entry takes `visibleWhen`, `requiredWhen` and `readonlyWhen`. They are evaluated in the page-component environment (`record`, `current_user`, `page.<var>`) over the live record, the saved row merged with the inline draft, and `record.<reference>.<field>` one hop is a contract read for a reference the page expands. While the reader edits a reference inline, the hop reads the row they picked (read once through the data source; until it arrives the hop is a fault and takes the fault direction below). An EMPTY reference reads null through an unguarded hop, so `record.stage.code == 'lost'` is false rather than a fault; a predicate that tests the reference itself (`record.stage != null && …`, `record.stage == null`) keeps it null. A section predicate that cannot be evaluated hides the section; an entry `visibleWhen` that cannot be evaluated shows the field, and `readonlyWhen` / `requiredWhen` that cannot leave it editable and optional. A `{ group }` section takes no `visibleWhen`: the object's field group owns it.

- `requiredWhen` draws the required marker and refuses the inline save before the write, naming the field (courtesy only: the server enforces what the object declares).
- Inline edit now honours the object field's own `readonlyWhen` and `requiredWhen` (and `visibleWhen`, while editing), resolves `{ $record }` comparands of `lookupFilters` against the record being edited, and applies `lookupAutofill`, as the record form does. A page that relied on inline edit bypassing a declared `readonlyWhen` loses that bypass.
- Lint: `page-field-path-invalid` now judges `record.<reference>.<field>` reads in these predicates (more than one hop, a missing segment and a multi-value reference are refused by name); new warning `page-details-required-when-unenforced` for a page `requiredWhen` the object does not enforce.
- `@object-ui/react`: the inline-edit session gains `registerValidator` / `validate`; `@object-ui/core` exports the page-environment helpers `pageConditionRecord`, `pageConditionScope`, `evalPageSectionVisible`, `resolvePageEntryState`.

Existing pages that use none of these keys, and objects that declare no field rules, are unchanged.
