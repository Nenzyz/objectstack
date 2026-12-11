---
'@object-ui/components': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

Clause-②: yes
Metadata-protocol: none

A list folder's filter holds nested groups in the console (ADR-0159 D8, slice FF1d, FF-AC11). The Filter builder gains an opt-in `allowGroups`: an Add group control, and each group in `conditions` draws as a card with its own AND / OR toggle, a NOT toggle and a remove control, to any depth. The folder editor opts in. A second, lossless fold (`listFolderCondition.ts`) opens a stored `FilterCondition` with `$and` / `$or` / `$not` groups as nested builder groups and writes it back key for key, so `(A AND (B OR C)) AND NOT D` and deeper opens, edits and saves without being flattened; what the builder still cannot hold (a related-column path, `$nor`, an operator it lacks) stays read-only. The `ViewFilter` carrier is not widened: `foldFilterGroupToSpecRules` keeps refusing a nested group, and personal views stay flat. A flat builder (no `allowGroups`) is unchanged. Strings ship in all twelve packs.
