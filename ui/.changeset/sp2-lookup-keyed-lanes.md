---
"@object-ui/plugin-kanban": minor
"@object-ui/plugin-list": minor
"@object-ui/plugin-view": minor
"@object-ui/types": minor
---

Clause-②: no
Metadata-protocol: semantic

The kanban board over a lookup (ADR-0160 S2). With `laneKey`, the board resolves the listed keys to the organization's records with one read (`resolveKeyedRows`), draws every listed lane in authored order titled with the record's display name (empty lanes included), paints `laneColors` on the lane header, buckets cards by the stored id (raw or expanded), writes the resolved id on a drop, and draws a key with no record as a disabled lane that is not a drop target. Before a drop the board evaluates the object's blocking `script` rules that read through the lane field with the target stage record bound as `record.<groupBy>`, prompts for the rule's `fields[0]` when it is empty, and shows the rule's message instead of submitting while it still holds. A `select` board is unchanged.
