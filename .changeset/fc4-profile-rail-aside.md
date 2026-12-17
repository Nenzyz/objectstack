---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
---

feat(record-page): `profile-rail` places a toggleable `aside` (ADR-0168 D6)

Clause-②: yes (widening)
Metadata-protocol: added

- `PAGE_TEMPLATE_SLOTS['profile-rail']` gains `aside`; the page gains `asideDefaultOpen?: boolean`. The aside is closed by default and draws no column while closed. When its single child is a `page:tabs`, each tab becomes a toggle button (label, icon) drawn by `PanelToggles` at the end of the record header's row, above every block of `main`; any other aside content gets one toggle named after the region. Pressing a button opens that tab beside `main`, pressing the open one closes it; below the layout's `@3xl` the open aside stacks under `main`. On a phone host face the toggles are drawn in the host's bottom action bar with the page actions.
- The reader's choice is a per-object workspace preference (`record.aside`), kept with the right-column switch; `asideDefaultOpen: true` opens the first tab for a reader who never chose. On a page with an aside the default right-column switch is not drawn.
- Lint: `page-aside-default-open-without-aside`.

A `profile-rail` page without an `aside` is unchanged; other templates are unchanged.
