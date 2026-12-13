---
"@objectstack/spec": minor
"@objectstack/lint": minor
---

Clause-②: no
Metadata-protocol: semantic

A kanban board can be keyed over a lookup (ADR-0160 S2): `kanban.laneKey` names a unique text field of the referenced object, `lanes` holds its values (order-prefixed codes such as `1_draft` are accepted; the identifier grammar for a board without `laneKey` moves from the parse to the lint), and `laneColors` paints the lane headers. `object-kanban` gains `laneKey` and `laneColors`. The lint refuses `lanes` on a lookup without `laneKey`, `laneKey` on a non-reference or without `lanes`, a `laneKey` that is not a unique single-valued text field of the referenced object, a non-identifier lane on a board without `laneKey`, and a `laneColors` key that is not a listed lane.
