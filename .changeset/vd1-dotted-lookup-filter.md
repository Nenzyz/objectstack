---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": minor
"@objectstack/lint": minor
---

Clause-②: no
Metadata-protocol: semantic

An array filter rule (`{ field, operator, value }`, a `[field, operator, value]` triple) cannot nest, so a condition on a related record's field is written as a one-level dotted relation path (`status.is_final`, `status.code`). The list door and the engine now lower that path to the nested relation form (`{ status: { is_final: false } }`) through `lowerDottedRelationFilterPaths` (`@objectstack/spec/data`), so list views, widgets and tabs can filter on a lookup row's flag or code; the related object's row scope and field permissions apply as they do for the nested form. A hand-written filter object keeps its dotted refusal, as do deeper paths and non-relation heads. The list-view field lint no longer reports a one-level relation path in a rule.
