---
'@objectstack/spec': minor
'@object-ui/types': minor
'@object-ui/components': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(ui): a `profile-rail` page template, and `presentation` / `labelLayout` / `emptyFields` on `record:details`, with Studio Page Designer controls

Clause-②: no
Metadata-protocol: added

`template: 'profile-rail'` places `header`, `sidebar` and `main`; the sidebar is a sticky profile rail beside a `main` workspace (usually a `page:tabs`) and stacks above it on a narrow container. `record:details` gains three optional keys: `presentation` (`card` | `flat`), `labelLayout` (`stacked` | `inline`) and `emptyFields` (`per-section` | `header-toggle` | `edit-only`). `columns` is unchanged. The Studio block inspector exposes all of them (each with a "Default" row that removes the key) plus the section `showBorder`, `collapsible` and `hideEmpty` toggles.

Existing pages render unchanged: the keys have no schema default and the renderer defaults equal today's output.
