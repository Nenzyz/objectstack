---
'@object-ui/components': patch
---

fix(record-page): the `profile-rail` aside draws one header toggle per `page:tabs` tab when the tabs are served in the wire shape (ADR-0168 D6)

Clause-②: no
Metadata-protocol: unchanged

The toggles read `properties.items` of the aside's `page:tabs` (a flat `items` still works); before, a served page drew one "Aside" toggle plus an inner tab strip.
