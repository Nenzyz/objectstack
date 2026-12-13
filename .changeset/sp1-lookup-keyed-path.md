---
"@objectstack/spec": minor
"@objectstack/lint": minor
---

Clause-②: no
Metadata-protocol: semantic

`record:path` can be keyed over a lookup (ADR-0160 S1): `stageKey` names a unique text field of the referenced object, `stages[].value` holds its values, and a stage gains `color` and `alternativeOf` and an optional `label`. The lint refuses a `stageKey` that is not a reference or not a unique single-valued text field, authored stages on a lookup without `stageKey`, a repeated keyed stage, and an invalid `alternativeOf`.
