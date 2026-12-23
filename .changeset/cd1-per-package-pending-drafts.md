---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/client': minor
'@objectstack/runtime': minor
---

fix(spec,metadata-protocol,client,runtime): per-package pending drafts for an App's shared pair

Clause-②: no
Metadata-protocol: additive

A draft held in an App's shared customization pair is read back from its member package's route, and the pending-drafts list serves `overridesPackage` (the body's `overrides.package`). `POST /packages/:id/publish-drafts` accepts `holdsPackage` to publish only the drafts a package route holds.
