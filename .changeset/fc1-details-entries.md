---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/types': minor
'@object-ui/plugin-detail': minor
'@object-ui/i18n': minor
---

feat(record-page): `record:details` field entries, one-hop reference paths, `emptyFields: 'show'` and a card density (ADR-0168 D1, D1b, D2, D9)

Clause-②: yes (widening)
Metadata-protocol: added

A `record:details` section's `fields[]` item may now be an entry object `{ field, label?, hideLabel?, colSpan?, span?, readonly? }` beside a bare name. An entry captions its cell with the page's own text (a string or an inline locale map), can hide the caption (it stays the cell's accessible name), spans columns, and is an explicit placement: the page-title and highlights dedupe never removes it. `field` may be a one-hop path `<reference>.<field>`, read from the page record's expanded reference under the reader's permissions and read-only; a value the reader may not read draws a muted "No access" mark, never the value, the id or the empty glyph.

- `emptyFields: 'show'` keeps every empty field in its cell: no fold, no toggle, the remembered choice is ignored.
- `density: 'comfortable' | 'compact'` tightens the card face; absent keeps today's face. `labelLayout: 'inline'` now holds down to the narrowest profile-rail width (the label column starts at a 12rem container, not 28rem).
- Lint: `page-field-path-invalid` (a path is exactly one hop through a single-value reference, each refusal names its segment), `page-details-entry-span-conflict` (`colSpan` beside `span`), `page-details-card-in-card` (a card-face `record:details` alone in a `page:card`).
- New locale key `detail.noAccess` in every locale.

Bare field names are unchanged. One existing face changes on purpose (D9): a `labelLayout: 'inline'` card now puts the label beside the value from a 12rem container, not 28rem, so a card of that layout between the two widths draws inline labels where it drew stacked ones. Metadata-protocol stays `added`: no stored key changes meaning, only the width at which an already-declared layout takes effect.
