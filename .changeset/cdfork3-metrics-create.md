---
'@object-ui/app-shell': patch
---

fix(app-shell): a record page drawn in create mode leaves out `record:metrics` (ADR-0158 D4.2 with ADR-0168 D5)

Clause-②: no
Metadata-protocol: unchanged

The metrics block reads a saved record and asks aggregates by its id, so it joins the id-bound blocks the create-mode prune leaves out.
