---
'@objectstack/spec': minor
'@object-ui/react': minor
'@object-ui/plugin-detail': minor
'@object-ui/plugin-form': patch
'@object-ui/app-shell': minor
---

feat(ui): a record page may serve create — New opens the object's record page in create mode (ADR-0158)

Clause-②: no
Metadata-protocol: none

A `kind: 'full'` record page bound to an object can declare `serves: ['create']`. New on that object then opens the page over a draft record instead of the object's form: the list toolbar and header, kanban and calendar add, mobile, a `?form=new` URL, `/<object>/new`, New on a related list (the parent link becomes the page's prefill) and the lookup field's quick create (hosted in the action modal, so the field keeps its half-filled form). Save inserts once and replaces the URL with `/<object>/record/<id>`, where the same page opens on the saved record. Cancel and Esc write nothing. Blocks that need a saved id (related lists, timeline, files, approvals, quick actions, the path) are left out of the create page, so it sends no request without an id.

An object whose record page does not declare `serves` behaves exactly as before on every entrance. The page served is the one the record route opens for the object in the app; there is no second selection rule. `serves` is refused on a page that is not a record page bound to an object, and on a page that is not `kind: 'full'`.
