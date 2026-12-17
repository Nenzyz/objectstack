---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/plugin-detail': minor
---

feat(record-page): related-list chrome and one-hop reference-path columns on `record:related_list` (ADR-0168 D3, D4)

Clause-②: yes (widening)
Metadata-protocol: semantic

- `record:related_list` publishes `collapsible`, `defaultCollapsed` and `filterable`, the three keys its list already honoured. A `collapsible` list that starts folded (`defaultCollapsed`, which needs `collapsible`) draws its title and the count the page already holds and reads no rows until it is opened; with no count held it draws no count rather than a false 0. No key has a schema default, so a list that authors none is unchanged. The by-parent read (`relationshipValueField`) is unchanged and pinned by a regression test.
- A column of a related list (a string, or `ListColumn.field`) may be a one-hop reference path (`customer.industry`), resolved against the list's child object. The list read expands the path's first segment (`buildExpandFields` in `@object-ui/core` learns it); the cell is read-only, not sortable and not searched; its caption is the target field's caption unless the column carries a `label`; a reference or target value the reader may not read draws the no-access mark.
- Lint: `page-field-path-invalid` also judges related-list columns, on the child object: two or more hops, a missing first or second segment and a multi-value reference are refused by name.

Existing related lists that author none of these keys, and columns that are plain field names, are unchanged.
