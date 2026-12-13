# ADR-0160: Lookup-keyed stages: the stage path and the stage board over a reference field

**Status**: Proposed (2026-12-13). Fork-only for now; written so it can be offered upstream later. `docs/adr/` is Tier H (Prime Directive #14): this record declares and implements nothing. Code slices are cut only after an independent fork review and the operator's acceptance, with the three questions below answered.
- **Date**: 2026-12-13
- **Builds on**: [ADR-0079](./0079-record-display-name.md) (the record display-name chain), [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md) (the `unique` scope vocabulary), [ADR-0137](./0137-predicate-fault-semantics-are-contract.md) D2 (a field predicate that cannot be evaluated refuses the write). The stage-change opt-in (`allowStageChange`, objectstack#28061), the declared kanban lanes (`kanban.lanes`, objectstack#28018 / #28211), the lane paging (objectui#12619), the board's `requiredWhen` prompt (objectui#4254) and the one-hop related binding of predicate rules (#18682) are the shipped behaviours this record extends.
- **Supersedes**: nothing.
- **Base read**: fork `origin/main` `e060a337f`. Number 0158 is held by an unmerged record on `feat/cdfork3-record-page-create`; [ADR-0159](./0159-list-folders-dynamic-and-static-folders-shared-by-grants-declared-by-packages.md) is on `main`. This record takes the next number after both.
- **Consumers**: `@objectstack/spec` (`RecordPathProps`, `KanbanConfigSchema`, the JSON-schema baseline), `ui/packages/types` (the `record:path` mirror), `@object-ui/core` (one key resolver), `ui/packages/plugin-detail` (`record:path`), `ui/packages/plugin-view` and `ui/packages/plugin-kanban` (the board), `@objectstack/lint` (`validate-list-view-field-refs`, `validate-page-field-bindings`). No server package changes.

> Anchors in this record are `file:line` at `e060a337f`. Re-read them on the slice; line numbers drift.

## TL;DR

A business process whose stages are **rows of a lookup object** (an administrator adds, renames and retires stages at runtime, per organization) cannot draw a stage path or a stage board today. Both surfaces read stages only from a `select` field's inline options, or from authored stage values that must equal the stored value. A lookup stores a per-organization record id, which no package can author. This record adds one capability, **lookup-keyed stages**: the author names a unique **key field** of the referenced object, writes the stage list in key values, and the console resolves the keys to the organization's record ids at read time.

1. `record:path` gains `stageKey`; a stage row gains `color` and `alternativeOf`, and its `label` becomes optional (D1, D2).
2. A keyed path writes the resolved id; a key with no record in this organization is drawn disabled and never written (D3).
3. `kanban` gains `laneKey` and `laneColors`; keyed lanes are titled from the records, drawn when empty, written as ids. The board's pre-drop prompt gains the one-hop binding the server's predicate rules already have, so a rule can test the **target stage record** (D4). This deliberately does **not** let field-level `requiredWhen` read through the lookup (Q1).
4. The lint judges the new keys against the bound object (D5).
5. No server judgement, no `stageField` change, no history table (D6).

## Context

### What exists at the base

- **`record:path`** (`packages/spec/src/ui/component.zod.ts:2201`): `statusField`, optional `stages[]` of `{ value: string, label: I18nLabel, terminal?: 'won' | 'lost' }` (`:2219-2220`, `label` required), `allowStageChange` (`:2249`). The renderer (`ui/packages/plugin-detail/src/renderers/record-path.tsx`) takes authored stages, else `deriveStages(objectSchema, statusField)` from the field's inline `options` (`:364`); it compares each stage's `value` with the stored value `ctx.data[statusField]` (`:381`, `:509`); with no stages it draws the placeholder "no stages configured, and field … has no picklist options to derive them from" (`:515-525`). Terminals are classified explicit `terminal` → the option's declared `kind` → a spelling heuristic; lost stages are drawn in a separated group.
- **The stage press** (`recordPathStageChange.tsx:146`, `useStageChange`) writes `{ [statusField]: stage.value }` through `updateVia` with the `updated_at` concurrency token (`:198`). The server judges the move (`state_machine`, required fields, edit rights); a refusal is shown in place. What the path offers follows `stateMachineNextValues`.
- **The board** (`packages/spec/src/ui/view.zod.ts:2361`, `KanbanConfigSchema`): `groupByField`, `lanes` (`:2410`, an array of `SystemIdentifierSchema`, i.e. `^[a-z][a-z0-9_.]*$`, `shared/identifiers.zod.ts:102`), `summarizeField`, `titleField`, `columns`. `kanbanDeclaredLanes` (`ui/packages/core/src/utils/kanban-declared-lanes.ts`) maps `lanes` to the `object-kanban` node's `columns`, titled from the field's options; `ObjectView.tsx:2336` and `ListView` both call it. Without declared lanes and without options, the board makes lanes **from the loaded data** (`ObjectKanban.tsx:1530-1536`): one lane per distinct stored value, titled with the raw value, in no order, no empty lane. A drop writes the lane id (`handleCardMove`, `:1889`); lane paging queries each lane by its id (`laneQueryFilter`, `:899-900`).
- **The board's prompt** (`ui/packages/plugin-kanban/src/requiredWhenPrompt.ts:81`, `collectRequiredWhenPromptFields`) evaluates each field's `requiredWhen` on `{ ...record, [groupBy]: toColumnId }` with `@object-ui/core`'s `resolveFieldRuleState`, the evaluator the form and the server share.
- **Field-level predicates never read a related record.** `requiredWhen`, `readonlyWhen` and option `visibleWhen` read the record's own columns (`packages/spec/src/data/field.zod.ts:2520-2521`); a read through a reference faults, refuses the write (ADR-0137 D2) and is refused by `objectstack validate`. **Predicate rules do**: a `validations[]` `script` rule's `condition` is hydrated one hop through a reference field, `record.<ref>.<column>`, with only the named columns read under SYSTEM authority (`packages/objectql/src/validation/rule-validator.ts:468-489`). The validator's own note (`:548-559`) says hydrating field-level predicates "is a capability of its own".
- **Uniqueness** is `unique: boolean | 'organization' | 'global'` (`field.zod.ts:1586`, ADR-0120). `true` and `'organization'` mean one holder per organization.
- **The lint**: `validate-list-view-field-refs` judges `kanban.lanes` against `groupByField`'s inline options, and explicitly does not judge a lookup `groupByField` (`packages/lint/src/validate-list-view-field-refs.ts:417-441`, `:1235-1265`). `validate-page-field-bindings` judges `record:path.statusField` as a field name (`:248`).
- **No record-data translation.** The platform localizes metadata (labels, options), not record values. A lookup row's name is one string.

### The case this serves

A sales, service or order process modelled the way case-management products model it: the stage is a lookup to a stage object (`code`, `name`, flags such as `is_final`, `is_won`), the stage set is design-time metadata naming stage rows (order, color, alternative stages), and the row names are runtime data. Turning the stage into a `select` breaks per-organization runtime editing and every rule that reads the stage row; a mirrored `select` kept in sync by a hook gives two sources of truth; authoring record ids fails because ids differ per organization (stage rows are seeded per organization).

## Decision

### D1. The key field

`RecordPathProps` gains:

```ts
stageKey: z.string().optional()
  .describe('When statusField is a lookup or master_detail: the field of the referenced object whose values stages[].value holds. Must be a unique, single-valued text field of that object.')
```

When `statusField` is a `lookup` / `master_detail` and `stageKey` is set:

- `stages[].value` is a value of `stageKey` on the referenced object.
- The renderer resolves the listed keys to ids with **one read per block instance**, through the record context's data source, as any lookup read (organization wall, object and field permissions):
  `find(<referenced object>, { filter: { $or: [ { <stageKey>: { $in: <keys> } }, { id: <current id> } ] }, fields: ['id', <stageKey>, <display-name fields>] })`.
  The `id` branch fetches the record's current stage in the same read, so a record standing outside the set is named without a second request (D2, "outside").
  Blocks of one page that ask the same `(object, stageKey, keys)` share one answer.
- The resolver is one function in `@object-ui/core` (`resolveKeyedRows`), used by the path and the board, so the two never resolve differently.
- The stored value is matched by id, whether the record carries it raw (`"<id>"`) or expanded (`{ id, … }`).
- A read the reader is refused, or that fails, draws the placeholder with the reason ("stages could not be read"), never a rail that guesses.

Without `stageKey` on a reference `statusField`, the path keeps today's placeholder, now naming the missing key: "`record:path` — field "<field>" is a lookup; set `stageKey` to the referenced object's key field". On a `select` `statusField` nothing changes: `stageKey` there is a lint error (D5) and the renderer ignores it.

### D2. The stage row

A stage row becomes:

```ts
{
  value: z.string(),
  label: I18nLabelSchema.optional(),        // was required
  terminal: z.enum(['won', 'lost']).optional(),
  color: z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/).optional(),
  alternativeOf: z.string().optional(),     // another stage's value
}
```

- **Label.** On a keyed path, the label is the referenced record's display name (ADR-0079 chain) as the read returns it; the authored `label`, localized as today, is the fallback when the row is not readable or not found; the key is the last fallback. On a `select` path, an absent `label` falls back to the option's (localized) label, then the value. Authored labels on a `select` path are read exactly as today.
- **Color** paints the stage's indicator (the chevron or segment fill and the phone rail's dot). State stays readable without color: the stage's accessible name and its `data-stage-state` do not change meaning with or without `color`, and the current/completed treatments keep their non-color cues.
- **`alternativeOf`** names another stage's `value`. Two kinds:
  - A **non-terminal alternative** (no `terminal`, or `terminal: 'won'` is refused, D5) shares its parent's slot. The slot draws the parent; when the record stands at the alternative, the slot draws the alternative's label and color as `current`. It is never drawn as a slot of its own.
  - A **lost alternative** (`terminal: 'lost'`, `alternativeOf` = the `won` stage) keeps today's separated lost group. A `lost` stage without `alternativeOf` is drawn there as today.
- **Classification** keeps today's order: explicit `terminal`, then the option's `kind` (a `select` field only), then the spelling heuristic. A keyed path has no option kinds, so its terminals are the authored `terminal`s; the spelling heuristic does **not** run on a keyed path (its keys are data, and a heuristic would classify a tenant's stage by its spelling).
- **Outside the set.** A record whose stage is not in the set is drawn honestly: its stage's name as `current`, in its own slot after the forward stages, marked "outside this path"; no forward stage is drawn `completed`. A `select` path keeps today's drawing (no current stage) so that every existing path is unchanged; extending the rule to it is an open item.

### D3. The stage press on a keyed path

- `allowStageChange` on a keyed path writes the resolved **id**: `{ [statusField]: <id> }`, through the same `updateVia` call, token and refusal handling. Nothing else about the press changes: the server judges the move, hooks run on the ordinary update, a refusal is shown in place.
- A stage whose key resolves to no record in this organization is drawn disabled, with the accessible reason "stage not configured", and is never written.
- A slot with non-terminal alternatives offers the slot's stages as a choice inside the existing confirmation dialog (parent first, preselected); a slot without alternatives keeps today's single confirmation.
- `stateMachineNextValues` is asked with the resolved id. A `state_machine` rule on a lookup field is not made authorable by keys (D6).

### D4. The board over a lookup

`KanbanConfigSchema` gains:

```ts
laneKey: z.string().optional()
  .describe('When groupByField is a lookup or master_detail: the field of the referenced object whose values `lanes` holds. Requires `lanes`.'),
laneColors: z.record(z.string(), z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/)).optional()
  .describe('Lane color by lane entry (a `lanes` value; an option value on a select board without `lanes`).'),
```

- **`lanes` grammar.** With `laneKey`, `lanes` holds key values, which are data and need not be identifiers (`1_draft`). The element schema widens from `SystemIdentifierSchema` to a non-empty string with no surrounding whitespace. The identifier grammar for a board **without** `laneKey` moves to the lint (D5), which runs before every skip, so `os validate` and the publish gate still refuse a display label written as a lane; a `select` board whose options are inline was already judged by option membership, which implies the grammar.
- **Lanes.** The node's `columns` come from one resolver call (D1) over the listed keys: each lane's `id` is the resolved record id, its title the record's display name (the key when unreadable or not found). Listed lanes are drawn in the authored order, **empty lanes included**. A key with no record in this organization is drawn as a disabled lane titled with the key, marked "not configured", and is not a drop target. A record whose stage is not listed lands in `Uncategorized` (unchanged rule). Cards are bucketed by the stored id, raw or expanded.
- **Drop** writes the target lane's id. Lane paging (objectui#12619) queries each lane by that id; no change to its rules.
- **Colors** paint the lane header accent; titles and counts stay readable without them. `laneColors` also applies to a `select` board.
- **Collapse.** A keyed lane has no option `kind`, so no keyed lane starts collapsed.
- **The prompt's predicate root (the binding D4 names).** The pre-drop prompt (`collectRequiredWhenPromptFields`) keeps its field-level `requiredWhen` pass unchanged: its root is the record's own columns, `record.<field>` and `previous.<field>`, with `record.<groupByField>` = the target lane's **id**. It gains a second pass, over the object's blocking **predicate rules**:
  - a rule is considered when it is `type: 'script'`, `active`, `severity: 'error'`, runs on `update`, and its condition reads through `groupByField`;
  - it is evaluated on the post-drop record with **`record.<groupByField>` hydrated to the target lane's referenced row**, projected to the columns the condition names, the same shape the server's #18682 binding gives the same rule on the write (so `record.stage.is_final && !record.stage.is_won && !has(record.close_reason)` reads identically on both ends);
  - the columns are read in the lane resolver's query (D1 `fields` widened by the names the considered rules read), under the **reader's** permissions; a column the reader cannot read leaves the rule unevaluated and unprompted, and the server's refusal is shown in place as today;
  - a rule that is TRUE after the drop and was FALSE before it prompts for its `fields[0]` when that field is empty, visible, editable and has an edit widget (the existing four exclusions). After the dialog fills it, the rule is evaluated again; if it still holds, the dialog shows the rule's `message` and does not submit. Cancel writes nothing.
  - The server stays the judge: the combined PATCH is validated as any write.

  Field-level `requiredWhen` is **not** hydrated through the lookup (Q1). A consumer that wants "a lost reason is required when the target stage is a lost terminal" declares it as a `script` rule naming that field in `fields[0]`; on a `select` board the existing `requiredWhen` route is unchanged.

### D5. Lint and validate

`validate-list-view-field-refs` (boards) and `validate-page-field-bindings` (paths, the module that already judges `record:path.statusField`) gain these rules, each judged against the bound stack with the usual `unknowable` skips (ADR-0072 D1):

| rule | where | severity |
|---|---|---|
| `kanban.lanes` on a `lookup` / `master_detail` `groupByField` without `laneKey` | boards | error |
| `laneKey` on a `groupByField` that is not a reference | boards | error |
| `laneKey` without `lanes` | boards | error |
| `laneKey` / `stageKey` naming no field of the referenced object, or a field that is not single-valued text with `unique` ∈ {`true`, `'organization'`, `'global'`} | both | error |
| a `lanes` entry not in identifier grammar on a board without `laneKey` (judged before every skip, as the repeated-lane rule) | boards | error |
| a `laneColors` key that is not a listed lane (or, without `lanes`, an option value) | boards | error |
| `stageKey` on a `statusField` that is not a reference | paths | error |
| a reference `statusField` with authored `stages` and no `stageKey` (it can only draw the placeholder) | paths | error |
| `stages[].value` listed twice | paths | error |
| `alternativeOf` naming no listed stage, itself, or a stage that is itself an alternative (no chains) | paths | error |
| `alternativeOf` on a `terminal: 'won'` stage; a `terminal: 'lost'` stage whose `alternativeOf` is not a `won` stage | paths | error |

Key **values** are data: whether `lanes` / `stages[].value` exist as rows is never judged at build time. A consuming package judges its keys against its own seed rows in its own tests.

The spec JSON-schema baseline, the `dropped-refinements` ledger (no new zod-only refinement is added: every cross-key rule above lives in the lint) and the `ui/packages/types` mirror of `RecordPathProps` move with the spec change.

### D6. Out of scope

- **`stageField` and option `kind`** stay `select` / `radio`-only. A lookup field gets no platform stage semantics (no "closed" filter, no kind).
- **No server-side stage judgement.** Which moves are legal stays with the object's own rules and hooks; nothing new is validated on the server.
- **No stage-history object in the platform.** Stage history tables are entities a package owns and writes from its hooks.
- **`state_machine` over a lookup** is not made authorable by keys.
- **Hydrating field-level predicates** (`requiredWhen` / `readonlyWhen` / option `visibleWhen`) through a reference: a capability of its own (Q1).
- **Localized record names.** The platform has no record-data translation; a keyed label is the row's display name in every locale (Q2).
- **Synthesized default pages** for an object whose stage field is a lookup: they keep the placeholder; only an authored `record:path` can be keyed.
- **Stage metrics** (time at stage, funnels, conversion): dashboards, not this record.

## Acceptance criteria to slices

| slice | criteria |
|---|---|
| **S1 path** (`record:path` over a lookup) | keyed path renders in authored order with record names (en and uk chrome; names per Q2); current stage by id, raw or expanded; `won` terminus, lost group, non-terminal alternative sharing a slot; `color` without loss of state; `allowStageChange` writes the id, a read-only reader gets a rail, a refusal is shown in place; outside-the-set record; a second organization with different ids renders and writes from the same metadata; an unresolved key is disabled and never written; every existing `record-path.*` test unchanged. |
| **S2 board + lint** | keyed lanes in order with names and colors, empty lanes drawn; unlisted stage in `Uncategorized`; drop writes the id, lane paging by id; the D4 prompt from a `script` rule reading the target stage row, Cancel writes nothing; `summarizeField` per lane as today; the D5 table, one test per row; a `select` board unchanged. |

Fork tests use a fixture app: `sp_fixture_stage` (`code` unique text, `name`, `is_final`, `is_won`) and `sp_fixture_deal` (lookup `stage`, `close_reason`), two organizations with different stage ids for the same codes, and users `alice` (may edit `stage`) and `bob` (read-only). Each criterion's test is written and run red first.

## Questions for the operator

- **Q1. The predicate root on the board.** The packet asked that a `requiredWhen` predicate on the board can read the target stage record. The platform deliberately never hydrates field-level predicates through a reference (server, client and `objectstack validate` agree; ADR-0137 D2), and a board-only binding would prompt for a field the server does not require. **Recommendation:** bind the target stage row for the object's `script` predicate rules, which the server already hydrates one hop (D4); field-level `requiredWhen` keeps the own-columns root. The alternative, hydrating field-level predicates one hop through the lookup everywhere (form, board, server, validate), is a separate record.
- **Q2. Stage names per locale.** A keyed stage's label is the lookup row's display name, the same string in every UI language (the platform has no record-data translation). **Recommendation:** accept for this record. A consumer that needs per-locale stage names either stores them and names its display-name field accordingly, or authors `label` per stage and accepts that a runtime rename is not reflected; a record-data translation capability is a separate record.
- **Q3. The `lanes` grammar.** Widening `kanban.lanes` entries from identifiers to any trimmed non-empty string moves the identifier check for non-keyed boards from parse time to the lint (still enforced by `os validate` and the publish gate). **Recommendation:** accept. The alternative, a separate `laneKeys` array beside `lanes`, keeps parse-time grammar but gives a board two lane lists to keep in step.

## Consequences

- A package can model a runtime-editable, per-organization stage lookup and still draw a clickable stage path and a stage board from metadata it can author once for every organization.
- Every keyed path or board costs one read of the stage object per block instance (shared within a page). Stage objects are small.
- `stages[].label` becomes optional for every path; a `select` path without labels reads its options' labels, which the derived path already did.
- The spec gains four keys and widens two (`label`, the `lanes` element); the published JSON schema changes accordingly.
- No server behaviour changes; the security envelope of the new reads is that of any lookup read by the reader.

## Alternatives considered

- **Make the stage a `select`.** Loses per-organization runtime values and the stage row's flags every rule reads. Rejected.
- **A mirror `select` kept in sync by a hook.** Two sources of truth; a row added or renamed at runtime does not appear. Rejected.
- **Author record ids.** Ids differ per organization. Rejected.
- **Derive the lanes from all rows of the referenced object.** No order, no way to leave a row out, no colors; it is the data-derived board of today with titles. Rejected in favour of an authored key list.
- **Server-side resolution (expand keys in the served page).** Moves organization-dependent data into served metadata, which is cached per artifact, not per organization. Rejected.

## Open items (read on the slice; not blocking acceptance)

- Whether the phone rail draws alternatives as a nested list or inline (S1, with the existing `record-block-record-reach` byte-identity test).
- The exact resolver cache key and its invalidation on a stage-row write within the page session (S1).
- Whether `laneColors` should also tint cards (S2; recommendation: header only).
- Whether a `select` path should also draw a record outside its stages as "outside this path" (today: no current stage). Not in S1, which keeps every `select` path byte-identical.

## Execution plan (after acceptance)

Two stacked fork branches, each test-first, reviewed by a separate worker, CI on the fork's runner: `feat/sp1-path-lookup-stages` (S1: spec row, types mirror, core resolver, `record-path.tsx`, `recordPathStageChange.tsx`, fixture) → `feat/sp2-kanban-lookup-lanes` (S2: `KanbanConfigSchema`, `kanban-declared-lanes.ts`, `ObjectKanban.tsx`, `requiredWhenPrompt.ts`, the two lint modules). Merged to fork `main` on the operator's OK; the status line is flipped in its own change after the merge.
