---
'@objectstack/spec': minor
'@object-ui/react': minor
'@object-ui/plugin-detail': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(ui): record page edit mode `open` — inputs at rest, Save and Cancel only while there are unsaved changes (ADR-0170, slice 1)

Clause-②: yes (widening)
Metadata-protocol: added

- **`PageSchema.recordEdit` (D1).** A record page bound to an object may declare `recordEdit: 'session' | 'open'`. There is no schema default: absent reads as `'session'`, today's behaviour (a double-click or the pencil enters a record-wide inline edit). `'open'` makes the open card the editor: every writable field is an input at rest and the save controls appear only while a change is pending. The key is refused, naming it, on a list page, an app page and a record page with no `object`, at the doors that refuse `serves` (the page parse and the registry's package door); it is valid on `kind: 'full'` and slotted record pages. A block-level `inlineEdit: false` on a `record:details` still wins for that block.
- **Editing and dirty are two facts (D2).** `InlineEditProvider` takes `mode` and `baseline`; the context gains `mode`, `dirty` (the draft differs from the saved record, normalising `null` / `undefined` / `''`, structural arrays and objects, and a reference by id) and `holdsDraft` (`'open'` ? `dirty` : `editing`, and always true in a create). In `'open'` mode the session is editing from mount while `canEdit` holds, `cancel()` / `reset()` clear the draft and stay editing, and `enter()` only names the field to focus. `setField` drops a key typed back to its saved value, and `revertField(field)` drops one key. If `canEdit` turns false while a draft is held, the draft is kept: Save is disabled with a reason and Cancel still works. A condition that makes a staged field read-only drops its draft key; a condition that hides it keeps it.
- **One meaning per reader (D2).** The stage path, the `page:header` `disableDuringInlineEdit` greying, the sticky save bar and the keyboard save read `holdsDraft`; the inputs read `editing`; the leave guard reads `dirty`. In `'session'` mode `holdsDraft` equals `editing`, so each answers as before.
- **Save (D2, D3).** The save logic of `InlineEditSaveBar` is lifted into `useInlineEditSave()` (exported from `@object-ui/plugin-detail`) so another face can share it; the sticky bar is the fallback face, keyed on `holdsDraft`. `Esc` in an `'open'` page reverts only the focused field.
- **Header and stage path (D4, D5).** On an `'open'` page the header `Edit` button is not drawn; the full record form stays reachable as an `Edit in form` entry in the `⋯` menu, disabled while a change is pending. The stage path is a readout with a hint while a change is pending and pressable when the card is clean.
- **Leave guard (D6) and phone fallback (D7).** The record page registers its draft with the unsaved-edits leave guard, and the record drawer's close and its row stepping go through it. A phone viewport (under 768 px) falls back to `'session'`; a desktop overlay drawer stays `'open'`.

Behaviour changes in `'session'` mode: a staged draft on a record page now asks before an in-app link, a reload, closing the drawer or stepping it to another row, where it was dropped silently; and the atomic save sends the changed keys only, so a draft value equal to the saved one is no longer written.
