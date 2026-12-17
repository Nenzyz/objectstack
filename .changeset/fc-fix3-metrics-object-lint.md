---
'@objectstack/lint': patch
---

fix(lint): `page-metrics-object-unknown` resolves objects across the artifact's packages and the platform (ADR-0168 D5)

Clause-②: no
Metadata-protocol: unchanged

A `record:metrics` aggregate over an object a dependency package of the artifact (`packages[]`) or the platform provides is no longer refused; an object nothing provides still is.
