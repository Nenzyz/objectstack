# ADR-0168: Record-page card primitives: field entries, one-hop reference paths, empty fields shown, conditional field state, related-list chrome, record metrics, a compact record profile and a toggleable aside

**Status**: Proposed (2026-12-17). Fork-only for now; written so it can be offered upstream later. `docs/adr/` is Tier H (Prime Directive #14): this record declares and implements nothing; code lands in the slices of the execution plan below, after acceptance.
- **Date**: 2026-12-17
- **Builds on**: [ADR-0079](./0079-record-display-name.md) (the display-name chain, and its 2026-10-18 addendum: a formula title reads one hop through a reference), [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md) (presentation is page-scoped; the object declares only semantic roles: `nameField`, `highlightFields`, `fieldGroups`, `imageField`), [ADR-0072](./0072-reference-scope-and-resolvability.md) D4 (no lookup dot-walk where the engine does not expand), [ADR-0124](./0124-server-enforces-client-is-courtesy.md) (the server enforces; the client courtesy layer is required where it is declared), [ADR-0137](./0137-predicate-fault-semantics-are-contract.md) (predicate fault directions), [ADR-0066](./0066-unified-authorization-model.md) D3 (field security is the server's), [ADR-0089](./0089-unify-visibility-predicate-naming.md) (`visibleWhen` is the one spelling), [ADR-0160](./0160-lookup-keyed-stages-path-and-board-over-a-reference-field.md) (the fork's previous record-page record).
- **Supersedes**: nothing.
- **Base read**: fork `origin/main` `3de85f176`. **Number**: upstream `objectstack-ai/objectstack` `main` holds records up to 0167 (read 2026-12-17), and the fork's 0160 already shares its number with upstream's 0160; this record takes 0168, the first number free in both registries, so that a later upstream sync adds no new collision.
- **Consumers**: `@objectstack/spec` (`RecordDetailsProps`, `RecordRelatedListProps`, a new `RecordMetricsProps` and `record:metrics` in `PageComponentType`, `PAGE_TEMPLATE_SLOTS['profile-rail']`), `ui/packages/types` (the record-component mirrors), `ui/packages/plugin-detail` (`record:details`, `DetailSection`, `emptiness`, `sectionFace`, `record:related_list`, `RelatedList`, the new `record:metrics` renderer), `ui/packages/components` (the page templates, `PanelToggles`), `ui/packages/app-shell` (`RecordDetailView`, `recordPagePayload`), `@objectstack/lint` (`validate-page-field-bindings`, `page-walk`), the console registry inputs. No server package changes; no new route.

> Anchors in this record are `file:line` at `3de85f176`. Re-read them on the slice; line numbers drift.

## TL;DR

A record page built from metadata cannot draw the record cards that business applications are made of: a profile rail of titled field cards, a field grid whose cells carry their own captions and spans, fields of a related record shown in place, empty fields kept in their cells, fields and sections that appear and become required by record state, detail lists that fold and filter, a row of figure tiles, and a side panel (feed, files, next steps) opened from the header. Each piece is small; together they are the difference between a generic detail page and a card a user recognises. This record adds them as **generic composites on the surfaces that already exist** (`record:details`, `record:related_list`, the `profile-rail` template) plus **one new block** (`record:metrics`), never one component per vendor construct.

1. A `record:details` section's `fields[]` item may be an **entry object**: page caption, hidden caption, column span, read-only, and it is an explicit placement that the title dedupe never removes (D1).
2. A field may be a **one-hop reference path** (`customer.web`), read-only, read from the page record's expanded reference under the reader's permissions (D1b).
3. `emptyFields: 'show'` keeps every empty field in its cell, with no fold and no toggle (D2).
4. Related lists take reference-path **columns** (D3) and publish their existing **collapse and search** chrome (D4).
5. `record:metrics` draws a row of **tiles**: a field of the record, an aggregate over related rows, or days since a date (D5).
6. The `profile-rail` template gains a toggleable **`aside`**: its tabs become toggle buttons at the end of the record header's row; no column while closed (D6).
7. Sections and field entries take **`visibleWhen`**, entries take **`requiredWhen`** and **`readonlyWhen`**, evaluated against the page record including one hop through its expanded references; inline edit honours the object's own field rules (D8).
8. The details **card face** gains a density option, inline labels that hold in a rail, and a lint warning for a card drawn inside a card (D9).
9. A reference entry (or the title field) may draw a **compact profile**: image, linked name, subtitle fields (D10).

D7 lists what stays out; translated lookup display names are a separate, follow-up record (Q6).

## Context

### What exists at the base

- **`record:details`** (`packages/spec/src/ui/component.zod.ts:1305`). Sections are `{ name?, label?, columns?, group? | fields, hideEmpty?, collapsible?, showBorder?, defaultCollapsed?, icon?, description?, headerColor?, count? }`; `fields` is `z.array(z.string())` (`:1389`), so a section cannot caption, span, lock or condition a single field. Block keys `presentation` (`'flat' | 'card'`), `labelLayout` (`'stacked' | 'inline'`) and `emptyFields` (`'per-section' | 'header-toggle' | 'edit-only'`) exist (`:1598-1615`). A group-reference section (`{ group }`) inherits the object field group's `visibleWhen` (`:1365`); an enumerated section declares no `visibleWhen`, so the lint refuses one there.
- **Field captions elsewhere.** `record:highlights` fields are `{ name, label?, readonly? }` (`component.zod.ts:1940-1955`); `element:form` fields have `label`, `colSpan` 1-4 clamped to the grid, `span`, `visibleWhen`, `readonlyWhen`, `requiredWhen` (`:6906-7011`). Form-view sections carry `visibleWhen` (`ui/view.zod.ts:4527`).
- **Empty fields.** In read mode the renderer folds empty fields behind a "Show N empty fields" toggle and auto-hides them when a section has at least 4 fields and at least 25% are empty (`ui/packages/plugin-detail/src/emptiness.ts:188-212`); the reader's choice is remembered per object (`useShowEmptyFields.ts`). No mode keeps empties in their cells.
- **The title dedupe.** `renderers/record-details.tsx:617-720` hides the field the page title shows and every field registered by a live `record:highlights` (ADR-0079 chain, objectui#8175, #9436). There is no way for an author to place the title field in a grid and keep it.
- **References.** The record page reads its record with every reference field expanded, filtered by the reader's field-read permission (`ui/packages/app-shell/src/views/RecordDetailView.tsx:1444-1449`, `buildExpandFields` in `ui/packages/core/src/utils/expand-fields.ts`); the `/page` request takes `expand` (`packages/spec/src/api/record-page.zod.ts:238`). So a referenced row's fields are on the page; no block may name them. Related-list `columns` are field names or `ListColumn` (`component.zod.ts:1783-1786`); the list's expand derives from column names (`buildExpandFields(fields, columns)`), so a dotted column expands nothing.
- **Predicates on the page.** A page component's `visibleWhen` binds `record` to the page's row and withholds the component when the predicate faults (`page.zod.ts:690`). An object field group's `visibleWhen` is declared fail-closed (`packages/spec/src/data/object.zod.ts:1409`) and is evaluated against the record's own columns: a group predicate that reads `record.<reference>.<field>` faults ("No such key") and the group stays hidden for every record. Inline edit in `record:details` reads none of the object field's `visibleWhen`, `readonlyWhen`, `requiredWhen`, drops `{ $record }` comparands of `lookupFilters`, and does not run `lookupAutofill`; the record form does all of them.
- **Related lists.** `RelatedList` has `collapsible`, `defaultCollapsed`, `filterable` (`ui/packages/plugin-detail/src/RelatedList.tsx:276-284`); `record:related_list` does not publish them. By-parent lists exist (`relationshipValueField`, `component.zod.ts:1694`; read client-side, objectstack#33609).
- **Figures.** `element:number` aggregates `count/sum/avg/min/max` over a `dataSource` with a `{record_id}` token (`component.zod.ts:3070`). It has no caption, icon, colour, date or "days since" format, no field-of-record value and no tile row; `{record.<field>}` tokens are out of scope by record (`packages/spec/src/data/context-tokens.zod.ts`).
- **Templates and panels.** `profile-rail` places `header`, `sidebar` (sticky rail) and `main` (`page.zod.ts:1586`; `ui/packages/components/src/renderers/layout/page.tsx:547-574`); it has no `aside`. `three-column` has an `aside`, always open. The console's default record page already has a reader-toggled right column: `PanelToggles` (`ui/packages/components/src/custom/panel-toggles.tsx`) drawn through `PageHeaderTrailingContext` at the end of the record header's action row, its state a per-object workspace preference (`RecordDetailView.tsx:1253`, `:5089-5113`; objectstack#27052, #27524).
- **Card face.** `sectionFace.ts` chooses `flat | card | bare`; the card face pads `px-3 sm:px-6`, `pt-3 sm:pt-4`, `pb-4 sm:pb-5` (`DetailSection.tsx:1089`). `labelLayout: 'inline'` switches to a label column only in a container of at least `@md` (28rem) (`DetailSection.tsx:777-792`), so in a profile rail (about 18-20rem) it stacks again. Every field draws its label row; none can be hidden.
- **Profiles.** An object may declare `imageField` (an `image` or `avatar` field, `object.zod.ts:1949-1980`). No block draws a compact profile (image, linked name, a subtitle) of a referenced record.

### The case this serves

A sales card (a deal, its customer and its contact person) needs, on one page: a rail of titled field cards (status and type; the contact person with photo, linked name and the contact's job title; the customer with logo, linked name, web site, industry and size), a two-column overview grid with page captions and spans, a row of tiles (probability, emails sent, calls made, days in funnel, created on), conditional fields (a loss reason only when lost), a required marker that follows record state, folding and searchable detail lists, and a side panel with the feed, files and open activities, toggled from the header. The same shapes recur on tickets, orders, contracts and invoices. Each decision below is phrased for any object.

## Decision

### D1. Field entries in `record:details`

A section's `fields[]` item is either a bare name (unchanged, byte for byte) or an **entry**:

```ts
{ field, label?, hideLabel?, colSpan?, span?, readonly?,   // D1
  visibleWhen?, requiredWhen?, readonlyWhen?,              // D8
  display?, subtitleFields? }                              // D10
```

- `field`: a field of the bound object, or a one-hop path (D1b).
- `label`: `I18nLabelSchema` (a string or an inline locale map). It overrides the field's caption **on this entry only**, as `record:highlights` and `element:form` fields already do. Default: the object field's caption, through the existing translation chain.
- `hideLabel: true`: no caption row is drawn; the value sits directly under the section heading (a titled card that reads "heading, value"). The resolved caption stays the cell's accessible name (`aria-label`), so a screen reader still hears it. In inline-edit mode the caption is drawn (an input needs a visible label).
- `colSpan`: 1-4, clamped to the section's column count; `span: 'full'`: every column. The two are exclusive (the lint refuses both on one entry). Same meaning as `element:form` (`component.zod.ts:7010-7011`).
- `readonly: true`: no inline-edit affordance on this cell, whatever the object allows.
- **An entry is an explicit placement.** The renderer's derived dedupe (the page-title field and the live `record:highlights` names, `record-details.tsx:617-720`) never removes an entry object. The author's own `hideFields`, `redactFields` and field-read permission (`enforceFieldSecurity`) still apply. Bare names keep today's dedupe.
- An entry may appear in `sections[].fields` only. The block-level `fields` (the flat list) and `hideFields` stay string arrays.

### D1b. One-hop reference paths

`field` (bare or in an entry) may be `<reference>.<field>`: exactly one hop.

- The first segment is a single-value reference of the bound object (`lookup`, `master_detail` or `user`); the second is a field of its target. A second segment that is itself a reference draws its display name (ADR-0079) and goes no further. This is the hop limit predicate comparands and formula titles already have (ADR-0079 addendum 2026-10-18).
- **Read path.** The value comes from the page record's expanded reference. The page already expands every reference the reader may read (`RecordDetailView.tsx:1444-1449`); this record makes that a contract for the references a path names: a page that names `customer.web` reads `customer` expanded, under the reader's own permissions on the target object and its fields. A reference the reader may not read, or a target row or field the reader may not read, draws a **refusal mark** (a muted "no access" mark, new in this record), never a value and never the empty-value glyph: an empty value and a refused one stay distinguishable. A reference that is set but whose row cannot be read never draws its id.
- **Read-only.** A path cell never offers inline edit; writing through a reference is a cross-record write and a separate decision (Q2). The entry's `readonly` is implied.
- **Caption.** Default: the target field's caption (translated as the target object's field). An entry `label` overrides it.
- **Lint.** `validate-page-field-bindings` resolves both segments and refuses, each by name: a missing first segment, a first segment that is not a single-value reference, a missing second segment, and any path of two or more hops.

### D2. `emptyFields: 'show'`

A fourth mode for `record:details.emptyFields`. In read mode an empty field is never folded or hidden: it renders in its authored cell with the empty-value glyph, so a grid keeps its positions, and no "Show N empty fields" toggle is drawn, per section or in the header. The remembered per-object show/hide choice is not consulted under `'show'` (and not written). A section's `hideEmpty: true` still hides a section whose fields are all empty; `hideEmpty: false` keeps it. The three existing modes are unchanged.

### D3. Reference paths in `record:related_list.columns`

A column (a string, or `ListColumn.field`) may be a one-hop path with the D1b rules, resolved against the **child** object (`objectName`). The list's read expands the first segment (the column-derived expand of `buildExpandFields` learns the path's first segment), under the reader's permissions on the target; a refused value draws the D1b refusal mark in its cell. The column caption defaults to the target field's caption; `ListColumn.label` overrides it. The cell is read-only, not sortable and not searchable unless the list read supports the path for that operation (sorting and searching a path are not added here). The lint resolves the path on the child object and refuses deeper paths by name.

### D4. Related-list chrome

`record:related_list` publishes three keys its inner `RelatedList` already honours (`RelatedList.tsx:276-284`): `collapsible` (the title row folds the panel; the count stays in the title), `defaultCollapsed` (needs `collapsible`; a collapsed list does not read its rows until opened, the count comes from the page's counts as today), and `filterable` (the in-panel search box, existing semantics). The keys enter the registry inputs and the types mirror. No new behaviour. The existing by-parent read (`relationshipValueField`, objectstack#33609) is unchanged and pinned by a regression test.

### D5. `record:metrics`

A new record-page block: a row of figure tiles about this record.

```ts
{ tiles: [{ label, value, format?, color?, icon?, description? }] }   // 1-6 tiles
value: { field }                                                      // a field (or a D1b path) of this record
     | { aggregate: 'count'|'sum'|'avg'|'min'|'max', object, field?,
         relationshipField, relationshipValueField?, filter? }      // rows tied to this record
     | { daysSince: { field } | <aggregate> }                         // whole days from a date to today
format: 'number' | 'currency' | 'percent' | 'date' | 'days'           // default: from the field type, else 'number'
color:  'neutral' | 'info' | 'success' | 'warning' | 'danger'         // closed token set
```

- **Rows tied to this record** exactly as `record:related_list` ties them: `relationshipField` on `object` stores the page record's `relationshipValueField` (default `id`). `field` is required for every aggregate but `count`. `filter` is the `ViewFilterElement` array the related list takes.
- **Read path.** One aggregate read per tile through the data door and the same aggregate path `element:number` uses (`/analytics/query`, SQL `COUNT/SUM/AVG/MIN/MAX … WHERE`), scoped like any list read (organization, row-level security, field security). A tile whose object or field the reader may not read draws a refusal state, never `0`. Tiles of one block are read together.
- **`daysSince`** draws whole days between the value and today in the reader's time zone; a missing date draws the empty glyph.
- **Presentation.** Each tile: caption, value, optional `icon` (a lucide name) and `color`. The value is readable without colour (the colour is an accent, never the only carrier). Tiles wrap on narrow widths.
- Valid on `type: 'record'` pages only (the lint refuses it elsewhere). `element:number` is unchanged. No `{record.<field>}` filter token is added (D7).
- The block takes the page-component `visibleWhen` like any block.

### D6. The `profile-rail` `aside`: a toggleable side panel

`PAGE_TEMPLATE_SLOTS['profile-rail']` becomes `['header', 'sidebar', 'main', 'aside']`, and the page gains `asideDefaultOpen?: boolean` (valid only with a `profile-rail` page that places an `aside`).

- **Closed is the default, and a closed aside takes no space.** While closed there is no aside column; `main` takes the width. Open, the aside is a fixed-width column (the template's rail width, the renderer's) beside `main`'s content, below the header row.
- **The toggles.** When the aside's single child is a `page:tabs`, each tab item becomes one toggle button (its `label`, its `icon`); pressing a button opens the panel on that tab, pressing the active one closes the panel. Any other aside content gets one toggle named after the region. The buttons are the existing `PanelToggles` control (a toggle group, `aria-pressed`), drawn **at the end of the record header's row, above every block of `main`** (a stage bar included), through the existing `PageHeaderTrailingContext` host slot; never inside the aside's column. A page with no header draws the group at the end of its own row above the body. The tab strip of that `page:tabs` is not drawn (the toggles are its strip).
- **State.** The open tab (or closed) is a per-object workspace preference, in the same store as the default page's right-column switch (`useWorkspacePreference`, `RecordDetailView.tsx:1253`); a reader's choice survives reloads. `asideDefaultOpen: true` opens the first tab on a reader's first visit.
- **One panel switch per page.** On an authored page with an `aside`, the default record page's right-column ⊟ toggle (objectstack#27524) is not drawn; the aside's toggles are the page's panel switches.
- **Narrow widths.** Below the width at which the template stacks its rail, an open aside renders below `main`; the toggles stay in the header row. On a phone host face the header draws no action row, so the toggles are drawn in the host's bottom action bar after the page actions; the open aside stacks under `main` there too.
- The other templates are unchanged; a `profile-rail` page without an `aside` is byte-for-byte unchanged. The lint refuses `asideDefaultOpen` without an `aside`, and an `aside` on a non-record page is allowed (the toggles then sit on the page's own header row).

### D7. Out of scope

No `{record.<field>}` filter token (D5 ties rows by relationship keys, per the "Out of scope" note of `context-tokens.zod.ts`). No write-through references (Q2). No reference path of more than one hop, anywhere. No sorting or searching by a path column. No timeline over declared sources and no junction-bound tag select (a later record). No per-locale display names of lookup rows (Q6, a later record). No compact list of a profile's contact points (communication options; a later record, Q7). No list-scope toggle on a related list ("show all of the customer's rows"). No inline new-row on a related list (recorded as an open item). No renderer change for bare-name fields under the three existing `emptyFields` modes.

### D8. Conditional field state in `record:details`

- **Where.** An enumerated section (`{ fields }`) takes `visibleWhen`. A field entry (D1) takes `visibleWhen`, `requiredWhen` and `readonlyWhen`. A group-reference section (`{ group }`) does not take `visibleWhen`: the object's field group owns it (the existing mixing rule, `derivedKeys`, gains `visibleWhen`).
- **Environment.** These predicates are evaluated in the **page-component environment** (the one `PageComponentSchema.visibleWhen` uses, `page.zod.ts:690`): `record` is the page's record, `current_user`, `page.<var>`. They are re-evaluated after every inline save and on every inline draft change.
- **One hop through an expanded reference.** In this environment `record.<reference>.<field>` is a **contract read** for a single-value reference the page reads expanded (D1b): `record.stage.code == 'lost'`. The lint resolves both segments (the D1b rules) and refuses more hops. This is not a dot-walk in the ADR-0072 D4 sense: the page record is read expanded, so the value is there; object-level predicates (field rules, field groups, validation) keep their own-columns root, unchanged (ADR-0160 Q1). The fork-measured case this closes: an object field group's `visibleWhen` that reads `record.<reference>.<field>` faults and the group stays hidden for every record; the page-level section `visibleWhen` is the place to write that condition.
- **References while editing and when empty** (FC-FORK-FIX2). The hop reads the row the reader picked: `DetailView` reads each draft reference once (`findOne` on the target) and the predicate sees that row; until it arrives, or when the read is refused, the hop is a fault and takes the direction below. An EMPTY reference reads null through an unguarded hop (`record.stage.code == 'lost'` is false, `!= 'lost'` true), because the page supplies a row of nulls for the hop fields the predicates read; a predicate that tests the reference itself (`record.stage != null && …`, `record.stage == null`) keeps it null, so the guard idiom still works. A reference nested in a draft of a multi-value or user reference is not read.
- **Fault directions** follow the records that already fix them: a section `visibleWhen` that faults withholds the section (as a page component and an object field group do); an entry `visibleWhen` that faults **shows** the field, and `readonlyWhen` / `requiredWhen` keep the render directions ADR-0137 D3 fixes for fields.
- **`requiredWhen`** draws the required marker while it holds and refuses the inline save (and the record form's save) with the field named, before the write. It is a courtesy (ADR-0124): **server enforcement is the object's own rule** (a field `requiredWhen` or a `validations[]` rule). The two must agree, and the lint warns when a page `requiredWhen` names a field for which the object declares no `requiredWhen`, no `required` and no validation rule listing the field.
- **`readonlyWhen`** removes the inline-edit affordance while it holds. The object's own `readonlyWhen` still decides the write on the server.
- **Inline edit honours the object's declared field rules.** Inline edit in `record:details` evaluates the object field's `visibleWhen`, `readonlyWhen` and `requiredWhen` with the record being edited, resolves `{ $record: <field> }` comparands of `lookupFilters` against that record, and runs `lookupAutofill`, exactly as the record form does. Today it ignores all five; ADR-0124 D6 makes the courtesy layer required where it is declared, so this is a conformance fix, not a new key. A page entry's predicate and the object field's predicate of the same kind both apply (AND for `visibleWhen`; OR for `requiredWhen` and `readonlyWhen`).

### D9. The details card face

- **`density: 'comfortable' | 'compact'`** on `record:details` (no schema default; the renderer default is today's `comfortable`). `compact` tightens the card face: padding, the section heading's size and margin, and the row gap. Pixel values belong to the renderer (as `FormSection.columns` says of breakpoints, `ui/view.zod.ts:4532`); the record declares the intent only. It applies to every face (`card`, `flat`, `bare`) and to print.
- **`labelLayout: 'inline'` holds in a rail.** Today the label column appears only in a container of at least `@md` (28rem), so an inline-label card in a profile rail stacks again. The renderer keeps the inline row in any container at least as wide as the narrowest rail a template draws (the `profile-rail` sidebar), with the label column capped (about 40%) and the label truncated with its full text as a tooltip; below that it stacks. The phone read-mode row stays inline as today.
- **No card inside a card.** A `record:details` with a card face placed as the only content of a `page:card` draws two frames round one panel. The lint warns (`page-details-card-in-card`), naming both nodes and the fix: drop the `page:card`, move its `visibleWhen` onto the `record:details` node, and use the section heading as the title.
- `hideLabel` (D1) completes the face: a titled card that reads "heading, value".

### D10. A compact record profile as a field entry

An entry with `display: 'profile'` draws a compact profile instead of a caption and a value:

- On an entry whose `field` is a **single-value reference**: the referenced record's profile — its image (the target object's `imageField`; initials of its display name when the object declares none or the value is empty), its display name (ADR-0079) as a link to the record, and up to three `subtitleFields` of the target, drawn in one muted line joined by " · " (a phone, email or URL value keeps its click-to-act widget).
- On an entry whose `field` is the bound object's **title field** (`nameField`, ADR-0079): the profile of the page's own record (its `imageField`, its name, not linked, its own `subtitleFields`).
- The read is D1b's: the expanded reference, under the reader's permissions; an unreadable reference draws the refusal mark; an empty reference draws the empty-value glyph under `emptyFields: 'show'` and folds like any empty field otherwise. `subtitleFields` are field names of the profiled object (one hop at most from the page record, so no paths inside them); the lint resolves them and refuses a reference `field` that is multi-value, or `subtitleFields` without `display: 'profile'`.
- The caption row follows `hideLabel` like any entry (a card heading usually names the block, so authors write `hideLabel: true`). In inline-edit mode a profile entry on a reference draws the reference's ordinary picker.
- No new block: an image and a name are presentation of a reference that is already on the page, and the entry keeps it inside the card it belongs to, beside the target's other fields (`contact.job_title`).

## Acceptance criteria

Every criterion is a test written and run red first. Fork tests use a **generic fixture app**: `fc_fixture_customer` (`name`, `web` url, `industry` select, `employees` number, `logo` image, declared `imageField: 'logo'`), `fc_fixture_person` (`name`, `job_title`, `phone`, `photo` avatar, `imageField: 'photo'`, lookup `customer`), `fc_fixture_deal` (`name` = `nameField`, lookups `customer` → customer and `contact` → person, select `status` with `open`/`won`/`lost`, lookup `stage` → `fc_fixture_stage` (`code` unique, `name`), text `lost_reason`, `amount` currency, `created_at`, owner; an object validation rule "lost_reason required when stage.code = lost" with `fields: ['lost_reason']`), `fc_fixture_touch` (lookup `deal`, select `kind` `email`/`call`, select `direction` `in`/`out`), `fc_fixture_deal_stage_log` (lookup `deal`, `started_at`); users `alice` (edits deals) and `bob` (reads deals and customers, **no read on `fc_fixture_person`**, no read on `fc_fixture_touch`); a second organization with its own rows.

| id | decision | criterion |
|---|---|---|
| AC-D1 | D1 | `{ field: 'amount', label: { en: 'Deal size', uk: 'Розмір угоди' } }` renders "Deal size" in en and "Розмір угоди" in uk; every existing `record:details` test is unchanged (bare names byte for byte). |
| AC-D2 | D1 | `colSpan: 2` spans two columns of a 2-column section; `colSpan: 4` in a 2-column section is clamped to 2; `span: 'full'` spans every column; `colSpan` with `span` is refused by the lint. |
| AC-D3 | D1b | `customer.web` renders the customer's value, read-only, captioned with the target field's caption; for `bob`, `contact.job_title` renders the refusal mark and no value reaches the DOM; the page record read carries `expand` for `customer` and (for `alice`) `contact`. |
| AC-D4 | D1b | The lint refuses, each by name: `customer.web.x`, `missing.web`, `customer.missing`, `amount.x` (not a reference). |
| AC-D5 | D2 | `emptyFields: 'show'`: a section of 6 fields, 4 empty, renders all 6 in their cells with the empty glyph, no toggle, in read mode, after "hide" was stored for the object; the stored choice is not rewritten; `hideEmpty: true` still hides an all-empty section; the three old modes are unchanged. |
| AC-D6 | D1 | `hideLabel: true` draws no caption row; the cell's accessible name is the caption; in inline-edit mode the caption is drawn. |
| AC-D7 | D1 | An entry `{ field: 'name' }` (the title field) renders in the grid; the bare name `'name'` is still deduped as today; an entry named in authored `hideFields` is not drawn. |
| AC-D8 | D9 | `density: 'compact'` renders the compact face (a class or data attribute the test reads); absent, the face is byte-for-byte today's. |
| AC-D9 | D9 | `labelLayout: 'inline'` in a container of the `profile-rail` sidebar's width draws label and value on one row; below the stacking width it stacks; the phone row is unchanged. |
| AC-D10 | D9 | The lint warns `page-details-card-in-card` for a `page:card` whose only child is a card-face `record:details`, and not for a `flat` one or a `page:card` holding two blocks. |
| AC-C1 | D8 | An enumerated section with `visibleWhen: "record.status == 'lost'"` is hidden on an open deal and shown on a lost one, on load and after an inline edit of `status`. |
| AC-C2 | D8 | An entry with `visibleWhen: "record.stage.code == 'lost'"` (one hop) shows and hides with the stage; the lint refuses `record.stage.owner.name`; a group-reference section with `visibleWhen` is refused. |
| AC-C3 | D8 | An entry with `requiredWhen: "record.stage.code == 'lost'"` draws the marker on a lost deal and refuses the inline save with `lost_reason` empty, naming the field, before any write; on an open deal no marker. The lint warns for a page `requiredWhen` on a field with no object rule, and not for `lost_reason`. |
| AC-C4 | D8 | Fault directions: an entry `visibleWhen` naming a missing key shows the field; a section `visibleWhen` naming it hides the section. |
| AC-C5 | D8 | Inline edit honours the object field's `readonlyWhen` (no affordance while it holds) and `requiredWhen` (marker, save refused), as the record form does. |
| AC-C6 | D8 | Inline edit of `contact` offers only persons of the deal's `customer` (`lookupFilters` with `{ $record: customer }`), and picking a contact fills `customer` (`lookupAutofill`), as the record form does. |
| AC-L1 | D4 | `collapsible: true, defaultCollapsed: true` draws a collapsed panel with title and count and no row read; opening reads the rows. Probe, recorded either way: whether `RelatedList` has an inline new-row mode. |
| AC-L2 | D4 | `filterable: true` draws the search box; the existing search semantics hold. |
| AC-L3 | D3 | A column `customer.industry` on a child list of deals renders each row's customer industry through the list read's `expand`; for a reader without read on the target, the refusal mark; the lint refuses `customer.industry.x`. |
| AC-L4 | D4 | A list keyed by `relationshipValueField: 'customer'` still reads for itself and the page does not answer 400 (regression pin for objectstack#33609). |
| AC-M1 | D5 | A tile `{ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal', filter: [kind = email, direction = out] }` shows the deal's count; another deal shows its own. |
| AC-M2 | D5 | `relationshipValueField: 'customer'` counts across the customer's deals. |
| AC-M3 | D5 | `{ daysSince: { aggregate: 'max', object: 'fc_fixture_deal_stage_log', field: 'started_at', relationshipField: 'deal' } }` with `format: 'days'` shows whole days; `{ daysSince: { field: 'created_at' } }` works on the record itself; `{ field: 'amount' }` with `format: 'currency'` shows the record's amount. |
| AC-M4 | D5 | `format: 'date'`, `'currency'`, `'percent'` format by locale; `color` and `icon` render; the value text is present without colour. |
| AC-M5 | D5 | Security: `bob` (no read on `fc_fixture_touch`) sees the tile's refusal state, not `0`; a second organization counts only its own rows. |
| AC-M6 | D5 | The lint refuses `record:metrics` on a non-record page, an unknown object or field, a `relationshipField` that does not reference the page object (or, with `relationshipValueField`, the parent field's target), `sum` without `field`, and more than 6 tiles. |
| AC-A1 | D6 | A `profile-rail` page whose `aside` holds a `page:tabs` of two items draws two toggle buttons at the end of the record header's row, above `main`'s first block (a `record:path` in the fixture), and no aside column while closed; pressing one opens that tab beside `main`, pressing it again closes it; the state survives a reload, per object. |
| AC-A2 | D6 | `asideDefaultOpen: true` opens the first tab on first load; a `profile-rail` page without `aside` is byte-for-byte unchanged; the lint refuses `asideDefaultOpen` without an `aside`. |
| AC-A3 | D6 | At a narrow width an open aside renders below `main` and the toggles stay in the header row; the toggles are a group with `aria-pressed`. |
| AC-A4 | D6 | On a page with an `aside` the default right-column toggle is not drawn; on a page without one it is drawn as today. |
| AC-P1 | D10 | `{ field: 'contact', display: 'profile', subtitleFields: ['job_title', 'phone'], hideLabel: true }` draws the person's photo, linked name and "job title · phone" (the phone click-to-call); a person without a photo draws initials. |
| AC-P2 | D10 | `{ field: 'name', display: 'profile' }` draws the deal's own profile, name not linked. |
| AC-P3 | D10 | For `bob`, the contact profile draws the refusal mark (no name, no photo URL in the DOM); an empty `contact` draws the empty glyph under `emptyFields: 'show'`. |
| AC-P4 | D10 | The lint refuses `display: 'profile'` on a non-reference, non-title field, `subtitleFields` without it, and a path inside `subtitleFields`. |

## Questions for the operator

- **Q1. Explicit entries escape the title dedupe (D1).** An entry object is never removed by the page-title or highlights dedupe; a bare name still is. **Recommendation:** accept. The alternative, a block key `dedupeTitle: false`, works for bare names too but is a second switch for the same intent.
- **Q2. Reference paths are read-only (D1b).** **Recommendation:** accept; writing through a reference (editing the contact's job title from the deal) needs a cross-record write contract (permissions on the target, concurrency, audit) and is a later record.
- **Q3. Page-level `requiredWhen` is a courtesy (D8).** It draws the marker and refuses the client save; the server enforces only what the object declares, and the lint warns on a mismatch. **Recommendation:** accept. The alternative, compiling page `requiredWhen` into a server rule, would make a page change the data contract, which ADR-0085 keeps on the object.
- **Q4. One hop in page predicates (D8).** **Recommendation:** accept, limited to references the page reads expanded. Object-level predicates keep their own-columns root (ADR-0160 Q1 stands).
- **Q5. `record:metrics` is a new block (D5),** not an extension of `element:number`. **Recommendation:** accept: record-scoped by relationship keys, field-value and days tiles, a tile row; `element:number` stays as it is.
- **Q6. Per-locale display names of lookup rows.** A lookup row's display name is one string in every UI language (ADR-0160 Q2), so stage names and every lookup value render in the organization's seed language. **Recommendation:** a separate record (record-data translation of a lookup object's display field: a per-locale value store, the read path choosing the reader's locale, search and sort semantics). It is a data-layer capability, not a card primitive.
- **Q7. Contact points in a profile.** A compact list of a person's phones and emails (child rows, click to act) inside the profile card. **Recommendation:** a later record; D10's `subtitleFields` covers the single phone/email field case.

## Consequences

- A package can draw a recognisable business card from metadata: titled field cards in a rail, a captioned and spanned grid, related records' fields in place, empties kept, state-driven fields, folding and searchable lists, tiles, and a side panel from the header.
- `record:details` sections accept a second item shape; the published JSON schema, the types mirror and the registry inputs change. Bare names are unchanged, so no existing page changes.
- One new component type (`record:metrics`), one new template slot (`profile-rail` `aside`), one new page key (`asideDefaultOpen`), new block keys (`emptyFields: 'show'`, `density`) and three published related-list keys.
- New reads: one aggregate read per tile; a related list's expand gains path columns' references. Every read keeps the reader's organization, row and field security. No server behaviour changes.
- Inline edit in `record:details` starts honouring object field rules it ignored (D8); a page that relied on inline edit bypassing a declared `readonlyWhen` loses that bypass, which is the intended fix.

## Alternatives considered

- **One component per vendor construct** (a "contact compact profile", an "indicator widget", a "toggle tab panel"). Rejected: N single-use blocks, each a contract to keep; the composites serve every object.
- **Show related fields through a one-row related list.** Rejected: a list draws a table, a header row and a count for one value, cannot sit in a grid cell, and reads the row twice.
- **Formula fields on the object for reference values.** Rejected for display: it moves page presentation into the data model (ADR-0085), and a formula per displayed field multiplies schema; formulas stay the tool for computed data.
- **Page-level captions through the translation bundle only** (a key per section and field). Rejected as the only channel: an inline locale map is the existing `I18nLabelSchema` pattern; a bundle key can be added later without changing this shape.
- **Hydrate object-level predicates one hop everywhere** (form, board, server, validate). Rejected here: ADR-0160 Q1; page predicates read the already expanded record, which costs nothing new.
- **A `three-column` page for the side panel.** Rejected: its aside is always open and takes width; the card needs a closed-by-default panel toggled from the header.

## Open items (read on the slice; not blocking acceptance)

- The exact rail width at which `labelLayout: 'inline'` stacks, and the compact density values (slice 1; renderer constants, measured against the existing `@md` behaviour).
- Whether a collapsed related list's count is served by the page's existing counts in every case, or needs its own count read when the list is by-parent (slice 3).
- Whether `RelatedList` supports an inline new row; if not, recorded as a separate gap (slice 3, AC-L1 probe).
- The aside's open width and whether it is resizable (slice 5; recommendation: fixed, as the rail).
- Whether a `record:metrics` tile should link to the related list it counts (slice 4; recommendation: no, not in this record).

## Execution plan (after acceptance)

Six stacked fork branches on this record's branch, each test-first, reviewed by a separate worker, CI on the fork's runner once on the top branch; merged to fork `main` on the operator's OK; the status line is flipped in its own change after the merge.

1. `feat/fc1-details-entries`: D1, D1b, D2, D9.
2. `feat/fc1b-details-conditions`: D8.
3. `feat/fc2-related-list-chrome`: D3, D4.
4. `feat/fc3-record-metrics`: D5.
5. `feat/fc4-profile-rail-aside`: D6.
6. `feat/fc5-record-profile-entry`: D10.

Each slice leaves this record's id in the code it adds (`ADR-0168 D<n>`), anchors its load-bearing read points in `scripts/adr-anchors/`, regenerates the spec artifacts (`pnpm --filter @objectstack/spec check:generated --fix` after a build), keeps `registry-inputs-spec-parity` green, and carries a changeset with its two declaration lines: `Clause-②: yes (widening)` (new accepted keys and values; nothing that parsed before is refused) and `Metadata-protocol: added`, except `feat/fc1b-details-conditions`, whose inline-edit parity changes what declared object field rules do on an existing surface and so declares `Metadata-protocol: semantic`.
