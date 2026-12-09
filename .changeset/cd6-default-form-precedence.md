---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

fix(views): when several packages each serve a default form under one key, every door serves the same one

Clause-②: yes (widening) — four new readers and one type exported from `@objectstack/spec/ui` (`pickDefaultForm`, `outranksDefaultForm`, `dropOutrankedDefaultForms`, `isDefaultFormView`, `DefaultFormRankStamp`), and a new `_packageRank` field on served default forms; no accept set narrows, and a package-scoped read serves what it served before
Metadata-protocol: none

Two packages that each declare a default form for an object (both `<object>.form`, `isDefault`) used to resolve by the order their items were registered in: the by-item read and the app bundle served the first one, the console the last one the list served. One rule now answers everywhere (`@objectstack/spec/ui`: `pickDefaultForm`, `outranksDefaultForm`, `dropOutrankedDefaultForms`): a form bound to no package first, then the package installed later, then a package with no rank. The served view list keeps every package's item and stamps each default form with `_packageRank`, the index of its package in the install order (the dependency order of the artifact's packages, composition order among independent ones; a package installed after boot ranks last). `GET /meta/view?object=`, `GET /meta/view/<name>`, the app bundle, the console's merge and the data adapter's per-object read apply it. A package-scoped read still serves that package's own form.

Known limits (edges the current stacks do not reach):

- The console reads `isDefault` truthily for `form` and the server reads `=== true`; a form with a truthy non-`true` `isDefault` is a default for the console only.
- A non-default form served under the same key as a default form (`<object>.form`) always overwrites `formViews[key]` in the console, so that slot depends on arrival order between the two; the server keeps both rows. Same-key default and non-default forms are a name collision.
- The console keeps one `form` per object across keys: a default form named `<object>.wizard` from a later package displaces `<object>.form`, while the server rule is per `(object, name)`.
- Items of equal standing (two packages with no rank) go to the later arrival, and "later" is each door's own list order.
- An environment row bound to no package outranks every package's default form: an unbound customization of one package's form hides the later package's form for every caller until it is deleted.
