# ADR-0170: Record-page edit mode `open` — inputs at rest, Save and Cancel only when there are unsaved changes

**Status**: Accepted (2026-12-20); the operator accepted Q1–Q5 as recommended (rulings recorded under "Questions for the operator"). Fork-only for now; written so it can be offered upstream later. `docs/adr/` is Tier H (Prime Directive #14): this record declares and implements nothing; code lands in the slices of the execution plan below. Slices 1 (`feat/ie-fork1-record-edit-open`) and 2 (`feat/ie-fork2-open-card-faces`) are implemented on their branches, awaiting review and merge; the status line moves to Implemented in its own change after the last slice merges.
- **Date**: 2026-12-20
- **Builds on**: [ADR-0158](./0158-a-record-page-may-serve-create.md) (a page-level key on the record page, and the create session that already starts editing), [ADR-0168](./0168-record-page-card-primitives-field-entries-metrics-and-a-toggleable-aside.md) D8 (conditional field state evaluated on the inline draft; pre-save `requiredWhen`) and D9 (the details card `density`), [ADR-0169](./0169-translatable-text-fields-record-data-in-the-readers-locale.md) D4 (the writer's locale picks the write target; consoles send dirty fields only), [ADR-0124](./0124-server-enforces-client-is-courtesy.md) (the server enforces; the client courtesy layer is required where it is declared), [ADR-0049](./0049-no-unenforced-security-properties.md) (a declared value needs an enforcing reader). Upstream rulings kept unchanged: objectui#2407 (one atomic, OCC-guarded record write for the inline session), objectui#6868 (the server is the validation authority on the inline surface; no client rule evaluator), objectui#2572 (the session's keyboard and the header CTA greyed while a draft is held), objectui#2401 (inline edit is entered from the body, not from a header button).
- **Supersedes**: nothing. The default mode is today's behaviour, unchanged.
- **Base read**: fork `origin/main` `9348728c9` (2026-12-18). **Number**: the fork holds records up to 0169; upstream `objectstack-ai/objectstack` `main` holds records up to 0168 (read 2026-12-20; its 0168 is a different decision from the fork's 0168, a collision that already exists). This record takes 0170, the first number free in both registries.
- **Consumers**: `@objectstack/spec` (`PageSchema.recordEdit`, the placement refusal beside `serves`), `@objectstack/lint` (the same refusal at the registry door), `ui/packages/types` (the page mirror), `ui/packages/react` (`InlineEditProvider` / `InlineEditContextValue`), `ui/packages/app-shell` (`RecordDetailView`, `unsavedEdits.ts`, `recordDrawerStack`), `ui/packages/plugin-detail` (`InlineEditSaveBar`, `DetailSection`, `DetailView`, `HeaderHighlight`, `InlineFieldInput`, `recordPathStageChange`, `record-details`), `ui/packages/components` (`page:header` in `layout/containers.tsx`), `ui/packages/fields` (`FieldEditWidget`, the compact input face).

> Anchors in this record are `file:line` at `9348728c9`. Re-read them on the slice; line numbers drift.

## TL;DR

A record page today is read first and edited second: the user double-clicks a field (or its hover pencil) to start an inline session, every editable field turns into an input, and a sticky bar offers Save and Cancel until the session ends. Business applications that users already know work the other way: the open card **is** the editor. Every value the user may change is an input at rest, there is no "enter edit" step, and Save and Cancel appear only once something has changed.

This record adds that as a second **edit mode of the record page**, chosen per page, and builds it entirely from the machinery that exists: the page's single `InlineEditProvider`, its atomic `ifMatch` save and 409 dialog, the server's `VALIDATION_FAILED` mapped per field, the pre-save `requiredWhen` checks and draft conditions of ADR-0168 D8, the locale-targeted write of ADR-0169 D4, and the existing field-security, approval-lock and state-lock gates.

1. `PageSchema.recordEdit: 'session' | 'open'`; absent means `'session'`, today's behaviour (D1).
2. The session separates **editing** (inputs drawn) from **dirty** (a change is staged); in `open` it is always editing, and everything that today means "a draft is held" reads dirty (D2).
3. Save and Cancel are drawn in the `page:header` action row while dirty; a page without a header gets the existing sticky bar (D3).
4. The header `sys_edit` button is not drawn in `open` mode (D4).
5. The stage path is a readout while dirty, as it is today while a draft is held (D5).
6. The record page registers its draft with the unsaved-edits leave guard, in both modes (D6).
7. A phone viewport falls back to `'session'` (D7).
8. Rich text, markdown, html, file and image fields and related-list inline editing stay out of v1 (D8).
9. At-rest inputs use a compact face, mount heavy pickers on focus, keep an "open record" link on references, and follow one keyboard and focus order (D9).

## Context

### What exists at the base

- **One session per record page.** `RecordDetailView` mounts one `InlineEditProvider` around the whole page (`app-shell/src/views/RecordDetailView.tsx:5370`). Its `canEdit` is the header edit gate, the write grant, the approval lock, the edit action's `visible` and `disabledWhen`, and the state lock (`:5371-5378`). Body, highlights, rail and tabs share it, so one draft spans the whole page and survives tab switches.
- **The session state is one flag.** `InlineEditProvider` (`react/src/context/InlineEditContext.tsx:372-475`) holds `editing` and `draft`. `enter(field)` sets `editing`; `cancel()` and `reset()` share one teardown that clears the draft and sets `editing` false (`:432-442`). A create session (ADR-0158 D4) is already "always editing": `editing = creating || editingState` (`:389`), and teardown leaves it editing.
- **`editing` is read with two meanings.** As "draw inputs": `DetailView.tsx:335` (`isInlineEditing` → every `DetailSection`), `HeaderHighlight.tsx:70`. As "a draft is held, hold other writes": `recordPathStageChange.tsx:181` (the stage path becomes a readout), `components/src/renderers/layout/containers.tsx:1897`/`:2626` (header actions flagged `disableDuringInlineEdit` grey out), `InlineEditSaveBar.tsx:584-621` (the bar and its Esc / Cmd+Enter listener exist only while editing). Today the two meanings coincide; an at-rest mode separates them.
- **Entry.** `DetailSection.tsx:939` (double-click) and the hover pencil (`:957-975`); the per-field gate (`:552-596`) is read-only, computed, system, an excluded type, the field write grant, and the cell's `readonlyWhen`. `record-details.tsx:1287` turns inline edit on by default (`schema.inlineEdit ?? true`) behind the `recordEdit` affordance row.
- **Save.** `InlineEditSaveBar.tsx`: an empty draft just resets (`:482-486`); the registered pre-save checks run first (`:487-496`, ADR-0168 D8); then one `updateVia(…, draft, { ifMatch: updated_at })` (`:518-520`); a 409 opens `ConcurrentUpdateDialog` (`:561-570`); a `VALIDATION_FAILED` is drawn beside each field. The bar is `sticky bottom-0` (`:625`).
- **Header.** `sys_edit` opens the full record form; it is a labelled button that never folds into the `⋯` menu and carries `disableDuringInlineEdit: true` (`RecordDetailView.tsx:4754-4780`).
- **Editors.** `InlineFieldInput` routes select, boolean, number, currency, percent, address, location, lookup and user, and delegates the rest to `FieldEditWidget`. `fields/src/FieldEditWidget.tsx:173` `INLINE_EXCLUDED_FIELD_TYPES`: formula, summary, auto_number, file, image, avatar, signature, markdown, html, richtext, password, secret, object, grid, vector.
- **Leave guard.** `app-shell/src/chrome/unsavedEdits.ts` (`useRegisterUnsavedEdits`, `confirmUnsavedLeave`; `beforeunload` plus in-app link capture; Back/Forward is not covered, `:48`). `RecordCreateView` registers it (`CreateLeaveGuard`, `RecordCreateView.tsx:64-73`); **`RecordDetailView` does not**, so a staged inline draft on a record page is dropped without a prompt on navigation.
- **Viewport.** `components/src/hooks/use-mobile.tsx` (`useIsMobile`, below 768 px). The record page also measures its own container tier (`useRecordPageTier`, one column below 760 px).

### The case this serves

A consumer whose users come from a product where the open record card is always editable. On such a card the user clicks into "Phone", types, tabs to "Industry", picks a value, and presses Save in the header; Cancel throws both changes away; nothing marks a separate edit state. Required markers and conditional fields react to what is typed. The save is still one atomic write of the changed fields.

## Decision

### D1. `PageSchema.recordEdit: 'session' | 'open'`

`PageSchema` gains one optional key, `recordEdit`, with two values:

- **`'session'`** — today's behaviour, byte for byte: fields are read faces; a double-click or the pencil enters the record-wide session; the sticky bar shows while editing.
- **`'open'`** — the record page is an editor at rest (D2–D9).

There is **no schema default**: absent reads as `'session'` in the renderer, so no existing page changes and no published artifact changes value. The key sits on the **page**, as `serves` does (ADR-0158 D1), because the session is owned by the page host, not by a block; a package that does not own the object can opt its page in.

- The key is refused on a page that is not a record page bound to an object, at the doors that refuse `serves`, `isDefault` and `apps` there (`checkPageDefaultPlacement` for the parse, `misplacedDefaultPageRefusal` for the registry door). It is valid on both `kind: 'full'` and slotted record pages: the synthesised body is `record:details`, which honours the mode.
- A create session (ADR-0158 D4) is already always editing; `recordEdit` changes nothing about create except D3's placement and D9's faces, which apply to the same page.
- A block-level `inlineEdit: false` on a `record:details` still wins for that block: its fields stay read faces in either mode.
- Surfaces that are not the record page (the kanban, calendar and gantt record panels, which save per field through `onFieldSave`) do not read the key.

### D2. Editing and dirty are two facts; `open` is always editing

`InlineEditContextValue` gains:

- **`mode: 'session' | 'open'`**, the host's effective mode (D1 after D7).
- **`dirty: boolean`** — at least one draft key whose value differs from the saved record's value. The provider receives the saved record as a `baseline` prop. Comparison normalises `null`, `undefined` and `''` as equal, compares arrays and objects structurally, and compares a reference by id whether the saved row holds the id or the expanded row. `setField` drops a key whose new value equals the baseline, so typing a value back to what was saved makes the card clean again, and the atomic save sends **changed fields only** (the ADR-0169 D4 consequence: an unchanged served translation is never written back).
- **`holdsDraft: boolean`** — `mode === 'open' ? dirty : editing`. This is the one meaning "a change is pending; hold other writes".

The provider takes `open` the way it takes `creating`: in `'open'`, `editing` is true from mount while `canEdit` holds, and `cancel()` / `reset()` clear the draft, errors and saving state **without** leaving editing. `enter(field)` is a no-op beyond focusing that field. No autofocus happens at mount.

Every reader of `editing` is re-read by meaning:

| Reader | Reads | Why |
|---|---|---|
| `DetailView` / `DetailSection`, `HeaderHighlight` | `editing` | draws inputs |
| `recordPathStageChange` readout gate | `holdsDraft` | D5 |
| `page:header` `disableDuringInlineEdit` greying | `holdsDraft` | an app action may not run over an unsaved change; on a clean open card it runs |
| `InlineEditSaveBar` visibility, Esc / Cmd+Enter listener | `holdsDraft` | D3, D9 |
| Leave guard | `dirty` | D6 |

In `'session'` mode `holdsDraft === editing`, so each re-keyed reader answers exactly what it answers today.

**When `canEdit` turns false on a refresh** (an approval lock, a state lock, a revoked grant) the inputs fall back to read faces. A dirty draft is **kept, not dropped**: the Save/Cancel pair stays, Save is disabled with the lock reason, Cancel discards. No change disappears without the user seeing why.

### D3. Save and Cancel in the header while dirty; the sticky bar otherwise

The save logic of `InlineEditSaveBar` (empty-draft path, pre-save checks, atomic `ifMatch` write, 409 dialog, `VALIDATION_FAILED` per field, record-level refusal list, saving state) is lifted into one hook, `useInlineEditSave()`, with two faces that share it. Neither face changes what a save does.

- **Header face.** In `'open'` mode, while `holdsDraft`, `page:header` draws **Save** (primary) and **Cancel** at the start of its action row; they take none of the app's `maxVisible` slots and never fold into `⋯`. The record-level refusal list (a refused save that the server attributes to no field, or to a field the page does not draw) renders as an alert directly under the header. While clean, the header shows its usual actions and nothing else.
- **Fallback.** A record page whose layout draws no `page:header` gets the existing sticky bottom bar, keyed on `holdsDraft`. `'session'` mode keeps the sticky bar as today.
- **Reachability.** If the header can scroll out of view on a record page (see Q3), the sticky bar is also drawn while the header's Save is off-screen, so Save is never out of reach. One save at a time: both faces share the hook's `saving` state.
- A create session on an `'open'` page uses the header face too, with Save shown from mount (a create has nothing to compare with; it is always pending).

### D4. No header `sys_edit` button in `open` mode

In `'open'` mode the page host does not draw `sys_edit` as a header button: the card is already the editor, and a second "Edit" state is exactly what this mode removes. Because v1 leaves some field types without an inline editor (D8), the full record form stays reachable as a `⋯` entry, **"Edit in form"**, disabled while `holdsDraft` (it would stack a second session over the draft, the objectui#2572 rule). Whether to drop it entirely is Q1.

### D5. The stage path while dirty

The stage path stays an immediate, separate `ifMatch` write of the status field, as today. While `holdsDraft` it is a readout (the existing rule, now read through `holdsDraft`), with a hint that the pending changes must be saved or cancelled first. On a clean open card it is pressable, as it is outside a session today. Saving the draft and the stage change together is not decided here (Alternatives).

### D6. The record page's draft registers the leave guard

`RecordDetailView` registers `useRegisterUnsavedEdits(dirty, message)` from inside its provider, as `RecordCreateView` does. This applies in **both** modes: a staged session draft is lost silently today, and that is a defect, not a mode feature. The host's own exits that are not links also go through `confirmUnsavedLeave` while dirty: closing the record overlay drawer and stepping it to another row (`RecordStackDrawer` in `recordDrawerStack.tsx`, `onClose` and `useRecordDrawerStack`).

Browser Back/Forward (`popstate`) is not guarded platform-wide (`unsavedEdits.ts:48`); this record does not change that. It is a follow-up for the shell, not for this mode (Open items).

### D7. Phone viewports fall back to `session`

When the viewport is a phone (`useIsMobile()`, below 768 px), the effective mode is `'session'` whatever the page declares: inputs at rest double a card's height on a phone, and the touch session already exists there. The effective mode is re-read on resize; a dirty draft survives a switch (in `'session'` a held draft keeps `editing` true). The decision reads the **viewport**, not the page's container tier, so a record opened in a desktop overlay drawer stays `'open'` (Q4).

### D8. Out of scope for v1

- **Rich text, markdown, html** fields keep their read face in `'open'` mode (they are in `INLINE_EXCLUDED_FIELD_TYPES`); "Edit in form" (D4) reaches them. An inline rich editor is a follow-up slice.
- **File, image, avatar, signature** fields keep their read face, with their existing upload/replace affordances where those exist outside the session; no change.
- **Related lists**: rows stay read-only; `record:related_list` `editInline` and an inline new row are a follow-up (ADR-0168 open item).
- **Per-field autosave** (save on blur): not offered (Alternatives).
- No change to validation authority, to the atomic save, to the OCC token, or to any server behaviour.

### D9. The at-rest face, mounting, links and keyboard

- **Compact input face.** In `'open'` mode an editable field draws a compact input face sized to the read row it replaces (the `record:details` `density` of ADR-0168 D9 sets the size; no new key). Read-only, computed, system and excluded fields, fields a `readonlyWhen` holds, and fields the reader may not write keep their read face, so the card shows at a glance what can be changed. Labels stay the input's accessible name, including with `hideLabel`.
- **Heavy pickers mount on focus.** Lookup, user, multi-select, date and datetime fields draw a light trigger at rest (the value, formatted as its read face would, inside an input frame). The picker component, its popover and any option query mount on focus, click, or typing into the trigger. No lookup option read and no date-picker mount happens at page load.
- **"Open record" link on references.** An editable lookup or user field keeps a link icon beside its trigger that navigates to the referenced record (through the leave guard while dirty), with the existing hover card on the icon. The trigger itself edits; the icon navigates.
- **Keyboard.**
  - **Cmd/Ctrl+Enter** saves while dirty (unchanged).
  - **Enter** in a single-line text, number, currency, percent, email, phone or url input saves while dirty, unless an IME composition is in progress or a floating layer is open; in a textarea, a picker or a select, Enter keeps its own meaning.
  - **Esc** closes an open floating layer first (unchanged); otherwise, in `'open'` mode, it reverts **the focused field** to its saved value (removes its draft key). It never discards the whole card: Cancel does that (Q2). In `'session'` mode Esc keeps today's meaning.
- **Focus order** follows the visual reading order: header highlights, then the rail (`profile-rail` sidebar), then the main column, then the active tab. Templates keep DOM order equal to visual order; no positive `tabindex`. Read-only faces are not tab stops; their links are.

## Acceptance criteria

Every criterion is a test written and run red first. Fork tests use the **generic fixture app** of ADR-0168 (`fc_fixture_deal` with lookups `customer` and `contact`, select `status`, lookup `stage`, text `lost_reason`, currency `amount`, the object rule "lost_reason required when stage.code = lost"; users `alice`, who edits deals, and `bob`, who reads them), plus a richtext `notes` field and a translatable `name` (ADR-0169) on `fc_fixture_deal`.

| id | decision | criterion |
|---|---|---|
| AC-E1 | D1 | `recordEdit: 'open'` parses on a record page bound to an object; it is refused, naming the key, on a list page, an app page and a record page with no `object`, at both doors. A page without the key renders exactly as before (the existing record-page and inline-edit suites unchanged). |
| AC-E2 | D2 | On an `'open'` deal page `alice` sees inputs at rest for writable fields with no double-click, and no Save/Cancel. Typing into `amount` shows Save/Cancel; typing the saved value back hides them (`dirty` false, draft empty). |
| AC-E3 | D2 | Save sends one `update` carrying only the changed keys and the `ifMatch` token; afterwards the page is clean and still editing. A 409 opens the concurrent-update dialog; a server `VALIDATION_FAILED` is drawn beside its field; a page `requiredWhen` refuses before any write (spy: no `update` call). |
| AC-E4 | D2 | Cancel restores every field to its saved value and stays editing. With `bob`, every field is a read face and no Save/Cancel ever appears. An approval lock arriving on refresh while dirty turns inputs into read faces, keeps Save (disabled, with the lock reason) and Cancel. |
| AC-E5 | D2 | In `'session'` mode the stage path, header action greying, the sticky bar and Esc behave exactly as before (existing tests green, unmodified). |
| AC-E6 | D3 | While dirty, `page:header` draws Save and Cancel at the start of its row, outside `maxVisible`; on a page with no `page:header` the sticky bar shows instead. A refusal attributed to no drawn field renders under the header. |
| AC-E7 | D4 | In `'open'` mode no `sys_edit` button is drawn; `⋯` offers "Edit in form", disabled while dirty. In `'session'` mode `sys_edit` is unchanged. |
| AC-E8 | D5 | On a clean `'open'` card a stage press writes the status field; while dirty the path is a readout with the hint. |
| AC-E9 | D6 | In both modes, a dirty draft prompts on an in-app link, on `beforeunload`, on closing the overlay drawer and on stepping it to another row; a clean card does not prompt. |
| AC-E10 | D7 | At 375 px wide an `'open'` page behaves as `'session'`; resizing across 768 px while dirty keeps the draft. A desktop overlay drawer stays `'open'`. |
| AC-E11 | D8 | `notes` (richtext) is a read face in `'open'` mode; a related list's rows are not editable. |
| AC-E12 | D9 | A page with 10 lookups and 5 dates mounts no picker and issues no option read at load (spy on the data source and the picker component); focusing a lookup mounts its picker. A lookup trigger's link icon navigates to the referenced record. |
| AC-E13 | D9 | Enter in `amount` saves; Enter inside an open lookup popover selects the option and does not save; Enter during IME composition does not save; Esc on a changed `amount` reverts only `amount`. Tab moves highlights → rail → main → active tab. |
| AC-E14 | D2, ADR-0169 | A uk-locale writer who changes `amount` only sends no `name`, so no uk translation of `name` is created. |
| AC-E15 | ADR-0168 D8 | A `visibleWhen` / `requiredWhen` driven by `stage` reacts to the draft in `'open'` mode exactly as in a session (the D8 suite run against an `'open'` page). |

## Questions for the operator

**Rulings (2026-12-20): all five accepted as recommended.** Each question keeps its text; the ruling follows it.

- **Q1. "Edit in form" in `⋯` (D4).** **Recommendation:** keep it while v1 leaves rich text and files without inline editors; revisit when the rich-text slice lands. Alternative: draw no form entry at all in `'open'` mode, leaving those fields editable only from list or form surfaces.
  **Ruling: accepted.** `"Edit in form"` stays in the `⋯` menu in `'open'` mode, disabled while a draft is held.
- **Q2. Esc reverts the focused field, not the card (D9).** **Recommendation:** accept: on an always-open card Esc is pressed often to close things, and one keystroke should not throw away a whole card of changes. Alternative: today's meaning (Esc cancels everything).
  **Ruling: accepted.** In `'open'` mode `Esc` reverts only the focused field; Cancel discards the whole card.
- **Q3. Header Save when the header scrolls away (D3).** **Recommendation:** draw the sticky bar too while the header's Save is off-screen. Alternative: make the record page header sticky in `'open'` mode (a page-frame change; upstream `objectstack-ai/objectstack` is deciding the page frame in its own record 0167, "the page frame", which this fork does not hold, so a sticky record header is not decided here).
  **Ruling: accepted.** The sticky bar is also drawn while the header's Save is off-screen (slice 2 builds the header face and this rule; slice 1 builds the sticky fallback).
- **Q4. Viewport, not container, decides the phone fallback (D7).** **Recommendation:** accept: the drawer on a desktop has a keyboard and a pointer. Alternative: the page's container tier (one column below 760 px), which would also turn a narrow drawer into `'session'`.
  **Ruling: accepted.** The viewport width (`useIsMobile`, below 768 px) decides the phone fallback to `'session'`, not the page's container tier.
- **Q5. A field hidden or made read-only by a condition while it holds a draft value (ADR-0168 D8).** The base read found no code that drops such a key (see "Differences from the feasibility read"). **Recommendation:** drop the key when the field becomes read-only (the server would refuse or strip it anyway); keep it when the field becomes hidden, and list it in the refusal area if the server refuses it, as the record form does with fields off the page. Alternative: drop on both.
  **Ruling: accepted.** A condition that makes a staged field read-only drops its draft key; a condition that hides a staged field keeps it.

## Consequences

- A package opts a record page into a card that is always editable with one key; every other page, and every page on a phone, behaves as before.
- One new page key, published in the JSON schema and the types mirror; three additions to the inline-edit context (`mode`, `dirty`, `holdsDraft`) and one provider prop (`baseline`). Nothing that parsed before is refused.
- The record page's draft becomes leave-guarded in both modes; that is a behaviour change in `'session'` mode too (a prompt where a draft was silently lost).
- The atomic save sends changed keys only, in both modes. A draft key whose value equals the saved one is no longer sent; no server-visible difference except fewer no-op writes (and no accidental translations, ADR-0169 D4).
- More inputs are mounted on an `'open'` card; D9's lazy mount keeps the cost to light triggers until focus. A 40-field card must be measured on the slice (Open items).

## Alternatives considered

- **Click-to-edit one field inside today's session** (`inlineEditTrigger: 'click'` on `record:details`). Rejected as the answer to this case: the card does not look editable at rest, and a single click collides with copying a value and following a link. It stays possible as a separate block key later.
- **Per-field autosave** (save on blur or Enter, no Save/Cancel). Rejected: it reverses objectui#2407 (one atomic write so cross-field rules see one consistent record), breaks paired `requiredWhen` rules, multiplies audit rows and 409s, and is not what the users this mode serves expect either: their cards show Save and Cancel while changes are unsaved.
- **Mount the record form (`plugin-form`) inside the detail page.** Rejected: a second layout model (form sections against page blocks, tabs, rail and metrics) to keep in step.
- **A deployment-wide default instead of a page key.** Rejected for v1: the mode changes what a user sees on every card, so each page opts in; a deployment default can be added later on top of the key.
- **A stage press while dirty saves the draft and the stage together.** Deferred: it turns the stage path into a second Save button with its own confirmation and refusal story; blocking until saved or cancelled is today's rule and is kept.

## Differences from the feasibility read

The planning read that preceded this record (read-only, at `9348728c9`) was checked against the base; where it differs, this record follows the code:

1. It described the stage path as a readout "while a draft exists". The gate reads `editing`, not the draft (`recordPathStageChange.tsx:181`), as does the header greying (`containers.tsx:1897`). In an always-editing mode both would be permanent; D2 re-keys them on `holdsDraft`.
2. It suggested checking that the conditional-field code drops a draft key when its field turns hidden or read-only. No such code was found in `plugin-detail` or `react`; Q5 decides it.
3. It recommended hiding `sys_edit` outright. With rich text and files out of v1 (D8) that would leave those fields with no editor on the page; D4 keeps the form reachable from `⋯` and Q1 asks.
4. It placed the empty-draft Save path's `reset()` as harmless. In an always-editing mode `reset()` must not leave editing; D2 makes `open` behave as `creating` does.

## Open items (read on the slice; not blocking acceptance)

- Browser Back/Forward guard for every leave-guarded surface (`unsavedEdits.ts:48`), a shell follow-up.
- The compact input face's sizes per density, and whether the light trigger for date fields can be the native read face plus a frame (slice 2).
- Mount cost of a 40-field `'open'` card with lazy pickers, measured against the same card in `'session'` (slice 2).
- A locale hint on translatable inputs for a writer in a non-base locale (ADR-0169 D4 writes that locale's translation); not required for correctness.
- Rich text inline, and related-list `editInline` with an inline new row (slice 3, optional).

## Execution plan (after acceptance)

Stacked fork branches on this record's branch, each test-first, reviewed by a separate worker, CI on the fork's runner once on the top branch; merged to fork `main` on the operator's OK; the status line is flipped in its own change after the merge.

1. `feat/ie-fork1-record-edit-open`: D1, D2, D4, D5, D6, D7, and D3's sticky-bar fallback — the spec key and both placement doors, the types mirror, `InlineEditProvider` (`mode`, `baseline`, `dirty`, `holdsDraft`, open teardown), every `editing` reader re-keyed per the D2 table, `RecordDetailView` wiring and leave guard (both modes) and the overlay exits, `sys_edit` to `⋯`, the phone fallback. AC-E1 to AC-E5, AC-E7 to AC-E10, AC-E14, AC-E15.
2. `feat/ie-fork2-open-card-faces`: D3's header face (`useInlineEditSave` lifted out of `InlineEditSaveBar`, the `page:header` Save/Cancel and the refusal alert, the off-screen rule of Q3) and D9 (compact face, lazy pickers, reference link icon, keyboard, focus order). AC-E6, AC-E11 to AC-E13.
3. `feat/ie-fork3-rich-inline` (optional, its own acceptance): rich text, markdown and html inline behind `'open'`; related-list `editInline` and an inline new row.

Consumers opt their pages in after a pin bump that carries slices 1 and 2.

Each slice leaves this record's id in the code it adds (`ADR-0170 D<n>`), anchors its load-bearing read points in `scripts/adr-anchors/`, regenerates the spec artifacts (`pnpm --filter @objectstack/spec check:generated --fix` after a build), keeps `registry-inputs-spec-parity` green, and carries a changeset with its two declaration lines: `Clause-②: yes (widening)` and a `Metadata-protocol:` line (slice 1 carries `Metadata-protocol: added`, for `recordEdit`; slice 2 carries `Metadata-protocol: none`); slice 1 also states in its prose the `'session'`-mode behaviour changes (leave guard, changed-keys-only save).
