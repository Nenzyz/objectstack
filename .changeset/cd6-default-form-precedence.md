---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

fix(views): when several packages each serve a default form under one key, every door serves the same one

Clause-②: no
Metadata-protocol: additive (`_packageRank` on served default forms)

Two packages that each declare a default form for an object (both `<object>.form`, `isDefault`) used to resolve by the order their items were registered in: the by-item read and the app bundle served the first one, the console the last one the list served. One rule now answers everywhere (`@objectstack/spec/ui`: `pickDefaultForm`, `outranksDefaultForm`, `dropOutrankedDefaultForms`): a form bound to no package first, then the package installed later, then a package with no rank. The served view list keeps every package's item and stamps each default form with `_packageRank`, the index of its package in the install order (the dependency order of the artifact's packages, composition order among independent ones; a package installed after boot ranks last). `GET /meta/view?object=`, `GET /meta/view/<name>`, the app bundle, the console's merge and the data adapter's per-object read apply it. A package-scoped read still serves that package's own form.
