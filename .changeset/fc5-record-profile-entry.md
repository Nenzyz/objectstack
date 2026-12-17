---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/types': minor
'@object-ui/plugin-detail': minor
---

feat(record-page): a compact record profile as a `record:details` entry (ADR-0168 D10)

Clause-②: yes (widening)
Metadata-protocol: added

A `record:details` entry takes `display: 'profile'` and `subtitleFields` (up to three field names). On a single-value reference (lookup, master_detail, user) the entry draws the referenced record's profile: its image (the target object's `imageField`, initials of the name when the object declares none or the value is empty), its display name as a link to the record, and the subtitle fields in one muted line joined by " · " (a phone, email or URL value keeps its click-to-act widget). On the object's title field (`nameField`) it draws the page's own record (not linked). The read is the one-hop path read: an unreadable reference, target object or name field draws the no-access mark (no name, no image URL, no id), and an empty reference draws the empty-value glyph under `emptyFields: 'show'` and folds like any empty field otherwise. In inline-edit mode a profile on a reference draws the reference's ordinary picker.

- Lint: new errors `page-details-profile-invalid` (`display: 'profile'` on a field that is neither a single-value reference nor the title field, a multi-value reference, or a path) and `page-details-subtitle-invalid` (`subtitleFields` without `display: 'profile'`, a path inside it, or a name the profiled object does not declare).
- `@object-ui/types`: `DetailViewField` gains `display`, `subtitleFields` and the renderer-computed `profile`.

Entries without the new keys, and pages that use none of them, are unchanged.
