---
'@object-ui/react': minor
'@object-ui/plugin-detail': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
---

feat(ui): the open record card's faces — Save and Cancel in `page:header`, and a light at-rest input face (ADR-0170, slice 2)

Clause-②: yes (widening)
Metadata-protocol: none

- **Save and Cancel in the header (D3).** On a record page that declares `recordEdit: 'open'`, `page:header` draws Save (primary) and Cancel at the start of its action row while a change is pending. They take none of the `maxVisible` slots and never fold into `⋯`. They run the very save the sticky bar runs (one save, one `saving` state, the same 409 dialog and per-field refusals). The refusal of a rejected save, a refusal the server attributes to no drawn field, and the reason a lock that arrived while dirty disables Save, read in an alert directly under the header. A clean card draws none of it; `'session'` pages are unchanged.
- **The sticky bar as fallback (D3, Q3).** The bar publishes the session's save face and stands down while the header's Save is in view. It is drawn when the page has no `page:header`, and again when the header's Save scrolls off screen while the card is dirty (an `IntersectionObserver` on the header's Save group; where none exists the group counts as in view). New in `@object-ui/react`: `usePublishInlineEditFace`, `useInlineEditFace`, `useInlineEditHeaderState`, `useInlineEditHeaderReporter`. A create on an open page gets the header face too, from mount.
- **Compact at-rest input (D9).** On an open card an editable field's input is sized to the read row it replaces, by the `record:details` `density` (`data-inline-face="compact" | "comfortable"`); no new key.
- **Pickers mount on focus (D9).** Lookup, user, multi-select, date and date-time fields draw a light trigger at rest, showing the value as its read face would. The picker, its popover and any option or search read mount on focus, click or typing into the trigger; a card load issues no option read and mounts no picker.
- **Open-record link (D9).** An editable lookup or user field keeps a link icon beside its trigger that goes to the referenced record (with the reference hover card), where the host can route to one. The trigger edits; the icon navigates.
- **Keyboard and focus order (D9).** On an open card Enter in a single-line text, number, currency, percent, email, phone or url input saves while dirty, and never during IME composition, with a floating layer open, or inside a picker, textarea or select; Cmd/Ctrl+Enter saves; Esc reverts the focused field only, lazy triggers included. Read-only faces are not tab stops (their links are), and the profile-rail template keeps header, rail, main and the active tab in DOM order with no positive `tabindex`.
