---
'@objectstack/spec': minor
'@objectstack/objectql': minor
---

feat(spec,objectql): objectExtensions: additive `enable.files`

Clause-②: no
Metadata-protocol: none

An object extension may now declare `enable: { files: true }`, which turns the generic Attachments panel on for an object another package owns. It is additive only: `files: false`, `trackHistory` and any other `enable` key are refused with an explicit sentence, and the fold never clears a base flag. Two extenders declaring it are idempotent, and a tenant-authored `files` on the base yields (ADR-0029 D9.2a). The storage service's `FILES_DISABLED` gate reads the merged definition, so an extended object accepts attachments with no change there.
