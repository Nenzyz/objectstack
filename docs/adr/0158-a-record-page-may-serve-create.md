# ADR-0158: A record page may serve create — one page per object serves both New and Edit

**Status**: Proposed (2026-12-11). Fork-only for now (operator decision D4); written so it can be offered upstream later.
- **Date**: 2026-12-11
- **Builds on**: [ADR-0048](./0048-cross-package-metadata-collision.md) (a name is claimed by one package; the winner is the item every reader sees), [ADR-0049](./0049-no-unenforced-security-properties.md) (a declaration needs an enforcing reader), [ADR-0017](./0017-object-has-many-view.md) (form views: the surfaces this record leaves untouched).
- **Supersedes**: nothing.

## Context

Every route that creates a record ends in a form: the global modal (`ModalForm`), or the full-page `RecordFormPage` (`/:object/new`) for an object that declares `editMode: 'page'`. Both read the object's form view. The **record page** (`PageSchema` `type: 'record'`) is what an existing record opens on, and it is the surface a designer lays out. It has no create semantics: `RecordDetailView` needs a saved record and answers "Record not found" for an id-less URL, and nothing in the page metadata can say "this page is also where a new record is entered".

So an object whose record page is carefully designed shows one layout when you open a record, and a different one (the form view) when you create one. A designer edits the record page and sees New unchanged. Creatio, the product this fork's first consumer clones, has one record page per entity that serves both New and Edit; the operator decision for that consumer is to follow it.

The planner's code read lists every New entrance at the fork's pin (spike S-PA3, verdict RED):

| # | Entrance | Today |
|---|---|---|
| E1 | list toolbar / header New | `handleEdit` → `resolveRecordFormTarget` → modal, or `/:object/new` for `editMode: 'page'` |
| E2 | `?form=new` URL | the same modal, read from the URL |
| E3 | `/:object/new` route | `RecordFormPage` (an `ObjectForm`) |
| E4 | `navigate_create` action | URL `/:object/new` |
| E5 | New on a related list (parent prefilled) | `openChildForm` → modal for the child object, `formLink=<field>:<parentId>` |
| E6 | lookup field "create new" | `modal` action `{ objectName, mode: 'create' }`, resolves with the created record |
| E7 | kanban / calendar add | the E1 path; a calendar empty-day hand-off carries seed values |
| E8 | command palette | no create entry |
| E9 | mobile layout | the E1 path; the record surface makes create a full-screen overlay |

## Decision

### D1. A page declares `serves: ['create']`

`PageSchema` gains one optional key, `serves`, an array whose only member today is `'create'` (exactly one entry). A record page bound to an `object` that lists `'create'` is the page that object's **New** opens, in create mode. Absent, nothing changes.

- The key sits on the **page**, not on the object, so a package that does not own the object can declare it. An object extension cannot carry it (`ObjectExtensionSchema` is strict) and must not have to.
- A record page always serves **view** and **edit**; those are not listed. The array exists so a later purpose can join it without a new key. The enum is closed over what has an enforcing reader (ADR-0049): a value nothing reads is refused.
- The key is refused on a page that is not a record page bound to an object, at the doors that refuse the same placement for `isDefault` and `apps` (`checkPageDefaultPlacement` for the parse, which `defineStack`, `os validate` and the metadata save door run, and `misplacedDefaultPageRefusal` for the registry door).
- The key is for `kind: 'full'` pages only. A slotted page's body is synthesised by the console from the object, so there is no authored layout for New to share; `serves` on one is refused, and `pageServesCreate` answers false for it.

### D2. No second selection rule: the page New opens is the page the record route opens

The create-serving page is **the record page the record route would open for that object in that app** (`PageSchema.apps`, then `isDefault`, then declaration order, the ladder `usePageAssignment` already implements), provided it declares `serves: ['create']`. If it does not, the object has no create-serving page.

This is deliberate. The hand-off after Save is a `replace` to `/record/:id` that must land on the same layout; two ladders could pick two pages. The spec already refuses a second default and a second page per app for an object, and ADR-0048 already decides which package's item wins a name, so the `_packageRank` reading applies to the page exactly as it does to the view it replaces. This record adds no ranking of its own, and the resolver is one function (`resolveRecordPage`) that `usePageAssignment` and the New entrances share.

A page named by the named-page route (`/record/:id/page/:name`) is not a create target: that route names a page for an existing record.

### D3. One resolver, every entrance

`resolveRecordFormTarget` (`recordFormNavigation.ts`) is the single choke point. It takes `createPage: boolean`. For a **create** (no record id), an object with a create-serving page returns `{ kind: 'page', url: '/…/<object>/new[?prefill]' }` whatever `editMode` says. An edit, and an object without the page, return exactly what they returned before.

Whether the object has such a page is read by one hook, `useRecordPageServesCreate()` in `@object-ui/react`. It answers synchronously when the `page` metadata type is loaded and awaits `ensureType('page')` once otherwise, so a first click is never decided on an empty cache.

| # | Entrance | After this record |
|---|---|---|
| E1, E7, E9 | list / kanban / calendar / mobile New | resolver → `/<object>/new`. Seed values (calendar day) ride the query string as they do for `editMode: 'page'`. Mobile gets the page's own responsive layout; there is no separate full-screen modal for an object with the page. |
| E2 | `?form=new` | read once at mount; when the object serves create, replaced by `/<object>/new` (`replace`, so Back leaves no stale entry), carrying the link and seed params. A `formObject` child task resolves for its own object. |
| E3 | `/<object>/new` | `RecordCreateRoute`: the record page in create mode when the object serves create, otherwise `RecordFormPage`, as today. |
| E4 | `navigate_create` | already `/<object>/new`; E3 decides. |
| E5 | related-list New | `openChildForm` resolves through the same function; the parent link (`field:id`) becomes a query prefill `?<field>=<id>`, so the child page opens with the parent set. An object without the page keeps the `formLink` modal. |
| E6 | lookup quick create | **hosted, not navigated.** The field sits inside a half-filled parent form and its contract is "resolve with the created record". The `modal` action's `{ objectName, mode: 'create' }` branch renders the create-mode record page inside the action modal when the object serves create; Save resolves the action with the new record, Cancel with nothing. It is the same component, so the layout is the page's. An object without the page keeps `ModalForm`. |
| E8 | command palette | no entrance exists; none is added. |
| E10 | AI chat "Open the full form" | navigates to `/<object>/new` with the proposed values in router state (`recordFormAiDraft`). `RecordCreateRoute` merges them under the query prefill (query wins per field). The form's 「AI 建议」 per-field marks are not drawn on the page; the values are prefilled and nothing is saved until the person saves. |

**Limits.** The create page draws no master-detail lines (`record:line_items`) and no stage press (`record:path`): both need the saved id. A page author places `action:button`, `object-grid`, `list-view` or custom blocks bound to the record id knowing they are NOT pruned; only the closed `record:*` vocabulary is. The hosted quick create resolves the page with no app, so inside an app that scopes its own record page it can pick the default page; navigated entrances use the app.

**Where the modal stays.** (1) Every entrance for an object with no create-serving page. (2) Edit: this record changes create only; editing an existing record is the page's inline edit and the existing edit routes. (3) A child task whose object has no page, over its parent's record page.

### D4. Create mode of the record page

A new view, `RecordCreateView`, draws the page in create mode. It is a **sibling** of `RecordDetailView`, not a mode of it: that view runs some two hundred effects keyed on a saved record's id, and a create has none. The sibling mounts no id-keyed effect at all, so "no request without an id" holds by construction rather than by a guard per effect. It shares the page's own rendering path (`SchemaRenderer` over the authored page, `RecordContext`, the record-level inline-edit session) and the same prune that already removes related lists for unregistered objects. `/<object>/new` renders it through `RecordCreateRoute`, with no `recordId`. The rules:

1. **A draft, not a record.** The page's `record:details` and `record:highlights` blocks edit through the existing record-level inline-edit session (`InlineEditContext`), which starts already *editing*. Its base is `{ ...field defaults, ...prefill }`; the session's draft holds what the user changed. Default-value formulas are evaluated by the form engine's existing default resolver, not a second one.
2. **No request without an id.** In create mode the view issues no read or write whose URL or filter would carry the record id: the record read, the page payload, feed and activity reads, history, approvals, files, presence, favorites, recent-items tracking. Blocks that need a saved id (`record:related_list`, `record:activity`, `record:history`, `record:chatter`/`record:discussion`, `record:approvals`, `record:approval_decision`, `record:attachments`, `record:reference_rail`, `record:quick_actions`, `record:path`'s stage press) are **left out of the drawn page**, by the same prune step that already removes related lists for unregistered objects. A section that held only such blocks is left out with them. The page header shows no system actions (Edit, Delete, favorite, share); it draws the object's label and the record title field, which is empty on a draft.
3. **Required fields the page draws are blocked on the client; the server is the backstop.** Save refuses while a required field is empty, but judges only a field the page draws (`record:details` sections and fields and `record:highlights`; a details block that lists no field, bare or of only `{ group }` sections, draws the object's `highlightFields`, which are the ones judged, and group members are left to the server; a section field entry carrying its own `visibleWhen` is not judged) and the user can fill. It skips, and leaves to the server: a field the page does not draw (a hook or sequence fills it), one with `visibleWhen`, a `hidden` or `readonly` one, a stored-`expression` field, `formula`, `summary` and `autonumber` types, a server-resolved default (`NOW()`, CEL: `isRequiredInForm`), and a boolean (seeded `false`, so a required one is always satisfied). Emptiness is `isMissingForRequired`. The reason shows beside the field and nothing is sent. Every other refusal is the server's `VALIDATION_FAILED` envelope, shown beside the field it names, and a retry is possible. The opening prefill (query string, AI draft, parent link) is reduced to declared, writable fields (not `readonly`, `hidden` or computed).
4. **Save is one insert.** `dataSource.create(object, draft)` through the same path as the API, so object hooks, defaults, sequences and permissions run server-side. The Save control is disabled while the insert is in flight, so a double click inserts once. On success the URL is **replaced** with `/<object>/record/<id>` (same app, same page), and the page opens as a saved record: the blocks left out are drawn and load.
5. **Unsaved edits are guarded.** While anything is staged, a link click, a shell menu or a reload asks first (the console's unsaved-edits seam, the form page's own message); Cancel and a successful Save do not ask. **Cancel and Back discard.** Cancel (and Esc) navigates back to where New was pressed (history back when this console pushed an entry behind the page, else the object's list, as the form page does); no row exists to remove because nothing was written. A hosted create (E6) resolves the action empty.
6. **Permissions.** An object the user cannot create (`create` denied for the object) never shows New, as today; reaching `/new` anyway renders a refusal (the existing `form.noPermissionToSave` line) instead of the page. A field the user cannot edit renders read-only in the draft, as in edit.
7. **Locales.** Labels come from the page and the object through the existing translation path; create mode adds no key of its own: Save and Cancel are the inline-edit bar's `detail.save` and `detail.cancel`, which edit already uses, so New and Edit read the same words in every locale.

### D5. Objects without the page are untouched

`serves` absent → no entrance changes, the `/new` route is `RecordFormPage`, the lookup branch is `ModalForm`, `?form=new` opens the modal. Tests pin this per entrance.

## Alternatives considered

1. **A create flag on the object (`editMode: 'record_page'`).** Rejected: an object extension cannot carry it and the package that wants it does not own the object.
2. **A separate create page per object (`serves` on one page, `create_page` on another).** Rejected: two layouts again, which is the problem. The operator decision is one page.
3. **Navigate on lookup quick create.** Rejected: it abandons the half-filled parent form. Hosting the page in the existing action modal keeps the resolve-with-record contract.
4. **Render the form view with the page's layout.** Rejected: the page is blocks over a record, not a form; a translation between them is a second renderer.

## Consequences

- A designer edits one page and sees New, Edit and the saved record change together.
- `RecordDetailView` is not touched. `InlineEditProvider` gains a `creating` flag (starts editing, never leaves it) and `InlineEditSaveBar` a `create` prop (one insert of base values plus draft, Cancel and Esc hand control to the host).
- `@object-ui/plugin-form` exports `schemaDefaultValues`, so the draft opens on the same seeded defaults the form does instead of a second spelling.
- The server is unchanged: create goes through the existing insert door.
- The key is fork-only until offered upstream; a package that declares it against an upstream without the key is refused by the strict page schema, which is the intended failure.

## Verification

Fork tests drive a **fixture object and page**: one object with a create-serving record page and one without. Each acceptance criterion (a–j) maps to a test, and "no page → behaviour unchanged" is pinned for every entrance. The mapping from CD-AC16 (a–j) to tests is the header of `ui/packages/app-shell/src/views/RecordCreateView.test.tsx`; the entrance tests are `AppContent.recordPageCreate-adr0158.test.tsx` (list, calendar, kanban, mobile, `?form=new`, `/new`), `RelatedRecordActionsBridge.recordPageCreate-adr0158.test.tsx` (related-list New) and `useActionModal.recordPageCreate-adr0158.test.tsx` (lookup quick create).
