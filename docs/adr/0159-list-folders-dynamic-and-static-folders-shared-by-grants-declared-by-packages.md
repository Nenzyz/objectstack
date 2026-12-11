# ADR-0159: List folders: dynamic and static folders, shared by grants, declared by packages

**Status**: Accepted (2026-12-11), on the operator's rulings of the same day: Q1 yes, Q2 the full engine feature, Q3 yes. Fork-only for now (operator decision D4); written so it can be offered upstream later. `docs/adr/` is Tier H (Prime Directive #14): this record declares and implements nothing, and the operator has now accepted it, and FF1a cards may be cut. Amended 2026-12-11 after an independent review: the nested-filter read-only fallback moves to FF1b (D8), the admin hide of a declared folder gets a designed mechanism (D5), the leaf and its seam become their own slice, FF1c0 (D6), the static-folder size measurement gates the choice between the leaf and the capped list (D6, Q2), and private labels of the first consumer are removed. **Operator rulings, 2026-12-11:** Q1 decided YES (the static-folder member lookup carries the organization fence); Q3 decided YES (nested declared folders ship in FF1a, on the condition that FF1b shows a nested folder read-only instead of flattening it); Q2 decided: the full engine feature, the leaf with no size cap, after the measurement found 0 static-folder members in every section.
- **Date**: 2026-12-11
- **Builds on**: [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) (D3 a share widens edit, never delete; D7 no inert grants), [ADR-0139](./0139-engine-internal-semi-join-leaf-readable-parent-ids.md) (the engine-internal semi-join leaf: brand, position rules, refusal envelope), [ADR-0147](./0147-membership-scoped-rls-lowers-to-an-engine-internal-org-member-semi-join-leaf.md) and [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) (the first two further leaves, and the seam they share), [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) (no NULL organization).
- **Revisits**: ADR-0139 D1's "no second leaf", for one more leaf and nothing else (as ADR-0147 and ADR-0155 do). The prohibition stays the default.
- **Supersedes**: nothing.
- **Base read**: fork `origin/main` `f39d757c0`. ADR-0158-a-record-page-may-serve-create is on `feat/cdfork3-record-page-create` and unmerged; this record takes the next number after it. (A different record numbered 0158 exists on another open branch; cite by filename stem.)
- **Consumers**: `@objectstack/spec` (the `listFolders` metadata type, the leaf, `ShareSource` in `contracts/sharing-service.ts:124`), `@objectstack/platform-objects` (three new objects), `@objectstack/plugin-sharing` (the grant materialiser, its recompute binding), `@objectstack/objectql` (the leaf's seam), `@objectstack/driver-sql` and the drivers that inherit it, `@objectstack/driver-memory`, `@objectstack/rest` (the list door), `ui/packages/app-shell` (the tree, the filter builder).

## TL;DR

Creatio sections carry user-saved filters and folders: dynamic (a saved filter) and static (hand-picked records), nested, shared by rights, with favourites. The fork has per-user personal views and code-declared `listViews`, and nothing else (no folder, no membership, no shared user view, no nested filter at rest in the console). This record adds one feature, **list folders**, in four decisions on points the design left open:

1. **Grants stay correct through their own materialiser, not through sharing rules.** The existing rule recompute does re-run on team, position and business-unit membership writes (evidence in D3). But it re-runs only for rules, and a rule is the wrong carrier for a folder grant: the rule list is capped at 1000, a record write evaluates every rule on its object, and every rule write rebinds all rule hooks. A folder grant therefore gets its own `sys_record_share` source (`list_folder`) and the three existing recompute modules gain a second input, the grants that name the written recipient (D3).
2. **A static folder's membership lowers to a new engine-internal semi-join leaf**, `FolderMemberIds` (provisional name), under its own Tier H section here, shaped exactly as ADR-0155's. Its risk is a further leaf and an unbuilt shared seam, so the leaf and its seam are their own slice (FF1c0). The operator ruled (Q2, 2026-12-11) to build it with no size cap; a bounded list is kept only as a documented alternative (D6, Q2).
3. **FF1d is the console's nested filter builder, nothing at the data layer.** A folder's `filter` is a `FilterCondition`, which nests natively. The refusal at `viewFilterFold.ts:206` guards the flat `ViewFilter` carrier, and stays. Declared folders may therefore nest from FF1a, so a consuming package need not wait for the console builder; the console must show such a folder read-only from its first release (FF1b, D8).
4. **The four recorded cuts stand**, two with a sharpened statement and one with a test that must pass for it to hold (D9).

## Context

### What exists at the base (read at `f39d757c0`)

- **Personal views** are per-user rows. `sys_personal_view` is owner-only: row scope `user_id == current_user.id` (`packages/platform-objects/src/identity/sys-personal-view.object.ts:84-88`), written through `packages/plugins/plugin-auth/src/personal-view-hooks.ts` and `personal-view-routes.ts`, saved from `ui/packages/app-shell/src/views/objectViewTitleSwitcher.tsx` ("Save as my view"). A package never carries them. They stay as they are.
- **Declared views**: `ViewSchema` carries `list`, `form`, `listViews` and `formViews` (`packages/spec/src/ui/view.zod.ts:5805-5815`). A list view's filter is a flat `ViewFilter`: rules `{field, operator, value}` (`ViewFilterRuleSchema`, `view.zod.ts:1048`) plus one any-of group `{or: [rules]}` that "cannot hold a group" (`ViewFilterOrGroupSchema`, `view.zod.ts:1189-1215`).
- **The query language nests.** `FilterCondition` carries `$and`, `$or` and a NULL-safe `$not` (`packages/spec/src/data/filter.zod.ts:2231-2262`, schema `:2332`).
- **Record sharing is enforced** by `plugin-sharing`: `sys_record_share` rows widen read and edit, never delete (ADR-0111 D3), and a manual grant takes only a `user` recipient (D7.1). Sharing rules take `team`, `business_unit`, `unit_and_subordinates`, `position`, `queue`, `field` recipients (`packages/spec/src/contracts/sharing-service.ts:481`) and materialise per-user rows.
- **One semi-join leaf exists in code**: `ReadableIds` (`packages/spec/src/data/readable-ids.ts:88-250`, SQL subquery at `packages/drivers/driver-sql/src/sql-driver-internal-helpers.ts:136-142`, memory driver at `packages/drivers/driver-memory/src/memory-readable-ids-member.ts`, MongoDB refusal at `packages/drivers/driver-mongodb/src/mongodb-filter.ts:996-1003`). **ADR-0155's and ADR-0147's leaves are Accepted and Proposed but not built**: no `SharedRecordIds` or `OrgMemberIds` exists anywhere under `packages/` at this base. The "built once" seam those records describe (their D4) does not exist yet.
- **Favourites and pins** exist per user for views (`objectViewTitleSwitcher.tsx`, `ui/packages/app-shell/src/layout/listViewFavorites.ts`; pin in `sys_user_preference`, key `list.view.pinned`).
- **A `summary` field is a stored roll-up column** recomputed on a child write (`packages/objectql/src/summary-enable-refresh.ts:4-32`: "the stored summary column keeps the value it had"; column creation `packages/drivers/driver-sql/src/sql-driver-column-creation.ts:568,964`), so the list filter treats it as a plain column.

### What Creatio does (the comparator product, summarised so this record stands alone)

A section has a folder table (`Id, Name, ParentId, FolderTypeId, SearchData`), a membership table with `ON DELETE CASCADE` (static folders only), a rights table (`Operation` 0 read, 1 edit, 2 delete, per user, role or position) and localised names. "Save filter" creates a dynamic folder whose `SearchData` is the filter; there is no separate saved-filter object. A user's folder is private until rights are granted. Shipped folders are `Data` bindings granted to "All employees". `SearchData` nests groups and carries aggregation conditions (for example "count of Lead by QualifiedAccount = 0"). The live tenant holds 48 dynamic and 6 static contact folders, and a 2-level "By channel" Lead tree.

## Decision

### D1. One folder object, one grant object, one membership object

Three platform objects (`packages/platform-objects`, a new `list-folders/` directory). All carry `organization_id` (ADR-0131).

- **`sys_list_folder`**: `object_name`, `label`, `description`, `parent` (self lookup, same object, no cycle), `kind` (`dynamic` | `static`), `filter` (a `FilterCondition`, dynamic only), `view_config` (columns, sort, grouping; a `ListView` subset, optional), `owner_id`. Sharing model `private`, so it enters the same read scope as any private owner-scoped record, and `sys_record_share` rows widen it (ADR-0111 D7.2 is met: `owner_id` and a private model).
- **`sys_list_folder_grant`**: `folder`, `principal_type` (`user` | `team` | `business_unit` | `unit_and_subordinates` | `position`), `principal`, `access` (`read` | `edit`). A grant is not itself shared. **Row scope:** a grant row is readable and writable only by the folder's owner, a holder of `edit` on the folder who also holds `manage_list_folders`, and an administrator with that capability; a plain reader of a folder cannot read its grant list. **Closure:** the three objects take the same explicit default-permission-set entries as `sys_personal_view`, with its admin-wildcard closure, so an organization administrator does not read another user's private folder through a wildcard (FF-AC2). **The generic share route** (`/data/:object/:id/shares`) is refused for `sys_list_folder`: the grant table is the one door, so the access dialog shows every grant.
- **`sys_list_folder_member`** (FF1c): `folder` (text: a `sys_list_folder` id, or the package key of D5), `object_name`, `record_id`, unique `(folder, object_name, record_id)`. A member row grants nothing on the record.

**Creatio principal mapping.** user → `user`; organisational role → `business_unit` (members of that unit only) or `unit_and_subordinates` (the unit's subtree); functional role → `team`; position → `position`; "All employees" → `unit_and_subordinates` on the root business unit. `unit_and_subordinates` is in the recipient vocabulary at `sharing-service.ts:481`, which an earlier draft list of principals omitted.

**Delete doors and the platform administrator (operator ruling 2026-12-11, FF1a review F1, F7).** A member's baseline carries no delete bit, so a folder and a grant are removed through `DELETE /api/v1/list-folders/:id` and `.../grants/:grantId` (owner, or a `manage_list_folders` holder). Both read and delete under `{ isSystem: true, attributedUserId: <caller>, tenantId: <caller's organization> }`, the shape of the platform's own-row delete door: the write is credited to the person who asked and stays inside their organization, so an administrator of one organization cannot see or remove another's folders. The subtree and grant cascade stays inside the deleted folder's organization. **The platform administrator (`admin_full_access`) keeps its wildcard on purpose:** it reads, executes and deletes any user's private folder (FF-AC2 names members, not platform administrators), and the delete is attributed to them in the audit trail. An organization administrator is closed by explicit `sys_list_folder` and `sys_list_folder_grant` entries without superuser bits and reads only what the sharing scope gives them. A parent folder is judged as the caller: a stored parent the caller cannot read, in another organization, or cannot change (owner or an `edit` share) is refused exactly as one that does not exist.

**The delete verb.** `sys_list_folder` follows ADR-0111 D3: delete stays with the owner, `manage_list_folders` holders (a new capability beside `manage_sharing`, `packages/spec/src/security/capabilities.ts:63`) and admins. A Creatio delete grant maps to `edit` (D9).

### D2. The list door: `folder=<id>`

The data list door accepts `folder=<id>` (also `folder=pkg:<key>` for a declared folder, D5). The server, not the client, composes the result. The door:

1. reads the folder as the caller, through the engine, so the owner scope and the sharing scope apply. A folder the caller cannot read answers **404**, the same answer as an id that does not exist, so a private folder's existence is not disclosed;
2. refuses a folder whose `object_name` differs from the listed object (**400**);
3. ANDs the folder's `filter` (dynamic) or the leaf of D6 (static) with the request's own `filter`, view and the object's RLS and sharing scope. The folder narrows; it never widens. A record the caller cannot read through the plain list is never listed by a folder (FF-AC4);
4. applies only the selected folder's own condition, never its children's. A folder tree is a grouping, not an OR of its subtree (as Creatio);
5. resolves tokens in the folder's filter (such as `{current_user_id}`) for **the reader**, not the folder's owner, and applies field-level security to the filter's fields. A dynamic folder whose filter names a field the reader cannot read must not become a membership oracle; FF1a carries a red test for it.

`find`, `count` and `aggregate` agree because the folder condition enters the one `where`. An object with no folders is untouched: the parameter is absent from every request and no tree toggle is offered (FF-AC12). The handler is located at FF1a, in `packages/rest/src/rest-server.ts`; the door is the only producer of the composed folder condition, so a client cannot spell it.

### D3. Grants: the materialiser, and what happens on a membership change

**Open point 1: does materialisation re-run when team, unit or position membership changes?** For sharing rules, yes, and the evidence is specific:

| Recipient of a rule | Membership write that moves it | Module | Behaviour |
|---|---|---|---|
| `position` | `sys_user_position` insert, delete, or update of `user_id`, `position`, `organization_id`, `valid_from`, `valid_until` | `recipient-membership-recompute.ts:143-150` (`RECIPIENT_MEMBERSHIP_SOURCES`) | after-hook, scoped to the written user, grants withdrawn before the write returns (`:19-25`) |
| `team` | `sys_team_member` insert, delete, update of `user_id`, `team_id` | same, `:151-157` | same |
| `business_unit`, `unit_and_subordinates` | `sys_business_unit`, `sys_business_unit_member` writes | `bu-tree-recompute.ts:122-128`, handler `:232-300` | revoke synchronous and complete (`revokeRuleGrantsForRetiredRecipients`), re-grant queued and coalesced on `ruleRegrantQueue` |

All three are bound outside the rule-rebind seam (`sharing-plugin.ts:1014` business units, `:1035` position and team, `:1040` queues), read `listRules()` live on every write, and run for system writes too (`recipient-membership-recompute.ts:85-90`). A business-unit **re-parent** moves a `unit_and_subordinates` rule, not a `business_unit` rule (`bu-tree-recompute.ts:40-50`). The re-grant half is asynchronous, so a user moved *into* a subtree may lack access until the queue drains (`bu-tree-recompute.ts:68-78`). Two limits stand in the code as read: a time passing (`valid_until`) is not a write, so a position holder's expiry is not event-driven, and the re-grant lag above. FF1a pins both with tests and documents them; this record does not change them.

**But a folder grant is not a rule, and a rule is the wrong carrier.** Reading the three recompute modules does not settle the question, because they list *rules*. Carrying folder grants as one `sys_sharing_rule` per grant (criteria `id = <folder>`) would inherit the recompute for free and break on scale:

- `listRules` reads stored rules at `limit: 1000` (`sharing-rule-service.ts:986-1000`); grant 1001 would be dropped from every recompute and every record pass, silently;
- a write of any `sys_list_folder` record runs `evaluateAllForRecord`, which iterates every rule on the object (`sharing-rule-service.ts:1499-1505`), so a folder edit costs O(grants in the organization);
- every rule write rebinds every rule hook (`sharing-plugin.ts:500-508`);
- the orphan sweep revokes `source: 'rule'` rows whose rule name is not live (`sharing-rule-service.ts:1435-1450`), so a grant row disguised as a rule would be swept the day the carrier changes.

**Decision.** A folder grant has its own materialiser in `plugin-sharing` (`list-folder-grants.ts`):

- It writes `sys_record_share` rows with a new `source` value `list_folder` and `source_id = <grant id>` (`sys-record-share.object.ts:264-281` lists `manual`, `rule`, `team`, `inherited`; this adds one). The orphan sweep reads `source: 'rule'` only, so the new source is outside it; the materialiser has its own sweep (grants whose `source_id` names no grant) on `kernel:bootstrapped`, beside the existing ones (`sharing-plugin.ts:1264`).
- It expands a grant's principal with the existing expanders (the position and team graph services' user-scoped checks `holdsPosition` and `teamHasMember`, and the business-unit subtree expansion), and grants through the existing `SharingService.grant`, so ADR-0111 D7 applies unchanged and the share rows are the ones the sharing read scope already enforces, including ADR-0155's leaf once built.
- It reconciles on a grant write (insert, update, delete), on a folder delete (a cascade beside `record-share-cascade.ts`), and on boot.
- **The three recompute modules gain a second input.** Each currently calls `listRules()`; each also asks a small `FolderGrantSource` for the grants whose `(principal_type, principal)` names the written recipient (an index on `sys_list_folder_grant (principal_type, principal)`), and reconciles each such grant for the written user. The cost stays what the modules document: scoped to one user and to the grants naming the recipient. The business-unit module keeps its revoke-now, re-grant-queued split for grants. FF1a work: the three modules and their tests (`recipient-membership-recompute.test.ts`, `bu-tree-recompute.test.ts`).
- **The queue is typed for rules.** The business-unit module's queued re-grant runs `ruleRegrantQueue`, a full `evaluateRule` pass. A folder grant needs either that queue generalised or a sibling; FF1a records which.
- **Fan-out, stated.** One `unit_and_subordinates` grant on a root unit materialises one share row per user per folder. That is acceptable for user folders, because declared folders (D5) are judged at read time and write no rows.
- **A known bound until ADR-0155 is built.** The sharing read scope reads a user's grants at `limit: 5000` (`sharing-service.ts:787`, `:910`), a per `(object, user)` cap that folder shares seldom reach, and the silent-drop hazard ADR-0155 ② documents. FF1a names it and does not change it.
- **Grant access levels.** `read` → share `read`; `edit` → share `edit`. A share on `sys_list_folder` widens the folder read and edit scope, never delete.

**What FF1a must prove**, each as a red test first: grant to a team, then add a member (gains), remove the member (loses); grant to a position, then assign, then unassign; grant to a business unit and to a subtree, then move a member and re-parent a unit (the loss is immediate, the gain after the queue drains); a folder with 1,500 grants (past the rule cap) recomputes fully; a folder edit does not iterate other folders' grants.

### D4. The metadata surface: `listFolders`

A package declares predefined folders as metadata: `listFolders: Record<string, ListFolderSchema>` on the same container as `listViews` (`view.zod.ts:5813-5815`), keyed per object like the views. A declared folder has:

- `name` (the record key, stable), `label` (a translatable label), `parent` (another key of the same object), `kind`, `filter` (a `FilterCondition`, validated against the object's fields: the field exists, the operator suits its type, and a related-column path validates when the engine's nested-relation lowering (`engine-query-lowering.ts:217`) resolves it; FF1a confirms that last point and refuses a path it cannot resolve, by name), optional `view_config`;
- `access`: absent means `read` for every member of the organization, or a list of `{principal_type, principal, access}` as D1;
- `favorite: true` (starred by default).

Validation at load: parent exists and is of the same object, no cycle (the Zod schema judges these), and the filter is checked against the object by the folder service on its first read of a declared folder (a folder that fails is logged by name, once, and omitted from every answer: it is never served and then refused at each read). The check is the stored-folder check (`validateFolderFilter`): every field exists, a related column is written nested beneath its lookup (`{ account: { type: 'a' } }`), and the dotted form (`account.type`) is refused at save and at load with the engine's own advice, because the engine refuses it at every read. *Amended 2026-12-11 (FF1a review F3, F4):* an earlier draft also asked for "a name is claimed by one package". A declared folder's id is package-qualified (`pkg:<package>:<object>:<key>`), so two packages declaring the same key on one object are two folders and nothing collides; no claim is enforced, and none is needed.

*Why `kind` against `filter` stays a refinement (FF1a review F8, measured 2026-12-11).* Expressing "a dynamic folder needs a filter, a static one carries none" as a discriminated union on `kind` parses correctly in Zod and emits a clean `oneOf`. It was tried and not kept: the authorable-surface contract (`gen:schema`, ADR-0104) reads a def's top-level keys, and a `oneOf` def has none, so the build reports all eight keys of `ui/ListFolder` as having disappeared. Re-baselining would erase the keys of the published folder contract to remove eight ledger sites. The eight `dropped-refinements` sites for kind-versus-filter therefore stay, as a recorded cost; the runtime rule is enforced in Zod and in the stored-folder hook.

### D5. Package folders are read, not stored

A declared folder is **not** a row of `sys_list_folder`. The folder service reads the union of the declared folders (from the metadata registry, for the caller's organization and enabled packages) and the caller's readable `sys_list_folder` rows, and serves one list. A declared folder's id is `pkg:<package>:<object>:<key>` (a user id never contains `pkg:`).

- **Access** to a declared folder is judged at read time from its `access` list through the same user-scoped graph checks as D3 (`holdsPosition`, `teamHasMember`, subtree membership), with no materialisation. This keeps a shipped folder free of `sys_record_share` rows and of any dependency on a record that does not exist.
- **Read-only to non-admins, and the hide mechanism.** Neither ADR-0146 (a whole-item override) nor ADR-0157 (a development-only design codec) provides a per-field hide, so this record designs one. A fourth platform object, **`sys_list_folder_override`**, holds `folder` (the declared id), `hidden` (boolean) and `label_override` (text), one row per declared folder per organization, with the same row scope and capability as the grant object (`manage_list_folders`). It has **no filter column**, so "an admin never edits a declared filter" is enforced by the schema, not by a rule. The folder service applies the override rows when it forms the union: a hidden folder is absent from the tree and from `folder=` (404), a label override replaces the translated label. An override on an id no package declares is ignored and swept at boot. The fork exposes it in the console as "Hide" and "Rename" in an admin's folder context menu (FF1b), and through the data API.
- **A user folder under a declared one**: the user row's `parent` holds the declared folder's id; the tree resolves it.
- **Parent visibility.** If a reader can read a child but not its parent, the tree shows the child at the top level, never a stub of the parent. **Copy** creates a private folder owned by the copier with no grants.
- **Static declared folders ship empty.** Their member rows carry `folder = pkg:...` (D1's text pointer). `edit` on a declared folder means **member edits only** (add and remove records of a static folder); it never renames, re-filters, moves or deletes it, which keeps FF-AC8's "a non-admin cannot rename, re-filter or delete it" true beside it. Because `folder` is text there is no FK cascade, so a declared folder that disappears from its package leaves orphan members until a sweep removes rows whose `pkg:` key is no longer declared (FF1c, on `kernel:bootstrapped`).
- **Translation**: the label resolves through the package's translation bundle (en, uk, ru in the fixture).
- **Deviation (recorded).** Creatio ships folders as data rows a user with rights may delete. Declared folders are code so upgrades flow and a consumer can test them.

### D6. Tier H: the static-folder membership leaf

**Open point 2: pick the design.** The question is how the list door says "records that are members of folder F" without an id list the engine cannot bound. ADR-0155 ② refused a capped id list for the sharing scope because a cap silently drops access past it; the same objection applies here. The design, stated in the shape of ADR-0139 D1–D3, ADR-0147 and ADR-0155 D1/D4:

- **The leaf.** One more engine-internal branded comparand, provisionally `FolderMemberIds`, declared in `packages/spec/src/data/` beside `readable-ids.ts`, with ADR-0139 D1's device unchanged: a `Symbol.for` brand, non-enumerable, frozen value; a copy that crosses JSON, structured clone or a wire arrives unbranded and is refused as a non-list comparand (`INVALID_FILTER`, 400), never dropped and never read as an empty list.
- **What it carries**: the object name, the folder reference (text), and the reader's user id, as ordinary enumerable properties, so two readers' leaves never compare equal. It carries no organization and no access scope.
- **Meaning.** The ids of the records of the named object that are members of the named folder. It compiles to:

  ```sql
  id IN (SELECT record_id FROM sys_list_folder_member
         WHERE folder = :folder AND object_name = :object
           AND record_id IS NOT NULL AND record_id <> '')
  ```

  one statement, so `find`, `count` and `aggregate` agree and a record in the folder once is one row. It binds a fixed handful of parameters, whatever the membership size.
- **Position.** Legal only as the `$in` comparand of `id` on the object it names: in that object's `where`, or inside the composed scope of a `ReadableIds` leaf whose parent is that object, composing under `$and`, `$or` and `$not` like any `$in`. Verbs: `find`, `findOne`, `count`, `aggregate`, `where` only. On any write verb, in a `having`, or at any other position the engine refuses it loudly, as ADR-0139 D1 refuses a misplaced `ReadableIds`.
- **Tenant wall.** Unlike ADR-0155 ① (which kept today's unscoped grant read for parity), there is no earlier behaviour to preserve, so the subquery **carries the outer read's tenant scope** on `sys_list_folder_member`, as `readableIdsSubquery` does for its parent table (`sql-driver-internal-helpers.ts:136-142`, `applyTenantScope`). Member rows carry the organization stamp (ADR-0131). Decided by the operator on 2026-12-11 (Q1: yes).
- **Executor seam.** The seam is ADR-0155 D4's: pass-through at the executor boundary (nothing to compose), position and verb checks, and the **recipient rule** applied to the leaf's reader: admitted only when the reader is the user of the reading context, or that context's delegator (ADR-0090 D10); a system context is the one exemption. A mismatch is a composition fault. The seam never replaces the reader.
- **No request can spell it.** No operator joins `VALID_AST_OPERATORS`, there is no CEL function and no authorable spelling. One producer writes it: the list door of D2, after the readable-folder check of D2 step 1. The static folder's member rows are never read into memory.
- **Evaluators, one answer each.** The census follows ADR-0155 D5: an evaluator evaluates the leaf exactly or refuses it, never answers a different set. `driver-sql` (`driver-sql/src/sql-driver.ts:6500-6520`; the SQLite and WASM drivers use its compiler) compiles the subquery. **Turso's remote transport is a separate evaluator**: it has its own `ReadableIds` walk and refusal path (`packages/drivers/driver-turso/src/remote-transport.ts:62-66`), so it evaluates the leaf or refuses it on its own terms, and FF1c0 states which. The OData driver and the analytics native-SQL compiler are further evaluators in the census: OData refuses, and the analytics compiler declines the query to the engine strategy for a folder-scoped read until ADR-0155's compiler work exists. `driver-memory` evaluates it by a hashed membership set per query (the device of `memory-readable-ids-member.ts`). `driver-mongodb` and `driver-odata` refuse the leaf with ADR-0139 D3's envelope (`packages/core/src/utils/readable-ids-driver-refusal.ts:234`, generalised to name the leaf; status 500, `INTERNAL_ERROR`, logged once per evaluator, never `INVALID_FILTER`): `folder=` of a static folder is answered with it, and **dynamic folders keep working on those drivers**, which is the reason the leaf is for static folders only. An object on another datasource than `sys_list_folder_member` is refused the same way. The recognition of a registration for the member table by name (a find hook or an object middleware that would be read around) follows ADR-0155 D4's two classes, **as built there**.
- **Sequencing, and what the leaf slice builds (FF1c0).** ADR-0155 D4 says whichever record's cards are cut first build the shared pieces, and neither builds a private copy. At the base neither record is built, and ADR-0155 D4 tabulates a seam shaped for its own leaf and ADR-0147's: the comparand door's option, the seam's checks, the refusal envelope with its once-per-evaluator log, the conformance case-set, a driver-capability declaration, the analytics compiler's decline, and the maintainer's rulings on storage classes (refusal at boot for a find hook or middleware registered for the table by name, refusal for an object on another datasource). So this record splits the work: **FF1c0 builds the leaf and only the part of the seam a read-only leaf needs**: the brand, the door's admission option (named by brand, so ADR-0155 adds its own beside it), the position and verb checks (find, findOne, count and aggregate in a `where`; no write form), the reader rule, the refusal envelope, the conformance case for this leaf, and the SQL, memory and refusing evaluators. It builds **none** of the sharing leaf's write form, the analytics compile, or the boot-time registration check; those stay ADR-0155's and are not owed by this record. If ADR-0155's cards land first, FF1c0 adds a row to what they built. FF1c0 reads the tree at its own base, and records which case it met. The alternative, stated: the operator may order ADR-0155's cards first and let FF1c0 reuse the whole seam; that delays static folders by those cards.

**Risk.** (1) A further Tier H leaf, in territory ADR-0139 D1 forbids by default; a fork-only decision for the operator, a maintainer approval if offered upstream. (2) The shared seam is unbuilt, so a divergence from ADR-0155's final shape would have to be reconciled; FF1c0's narrow scope limits it. (3) Some evaluators refuse. (4) The leaf is read by every static-folder list, so its index matters: the unique `(folder, object_name, record_id)` of D1 is the one the subquery uses.

**Decided (Q2, operator, 2026-12-11): the full engine feature, no size cap.** The leaf is built as specified above. The measurement that was owed found **0 members in every static folder, in every section** of the comparator's live tenant (6 static contact folders, all empty), so there is no evidence that static folders are large, and the operator chose the uncapped feature over a capped one. The measurement is recorded here as context, not as a reason: it does not argue against the leaf, and a folder built from a whole filtered list is still possible in use.

**Documented alternative, not adopted: a bounded list that refuses, never truncates.** Static folders could have shipped on an inline id list capped at `N` rows, with the organization wall applied: the door reads the folder's member ids and ANDs `id $in [ids]` with the rest; "Add to folder" past `N` refuses with 422 `FOLDER_TOO_LARGE`; a folder pushed past `N` by an import or a race answers 422 on read with the count and the cap, never a partial list, while removing members still works. It was weighed and rejected because it leaves a hard ceiling and rides the whole id list on the statement. It is recorded so a later reader knows what was not chosen. Nothing in FF1c depends on it.

### D7. Static folder lifecycle (M3)

- A member row exists per `(folder, object_name, record_id)`; adding twice keeps one (the unique index, with an upsert).
- A record in the recycle bin stays a member row and is not listed (the list's own soft-delete filter applies); a restore lists it again; a purge deletes its rows. The purge hook is a sibling of `record-share-cascade.ts` (the engine's after-delete hook on any object that has folders).
- Deleting a folder deletes its members (a hook; `folder` is text, so there is no FK cascade, D1). Deleting a folder with children deletes the subtree only if the caller may delete every node, otherwise it refuses and names the blocking folder (FF-AC5).
- Membership edits need `edit` on the folder. A member row names a record by pair `(object_name, record_id)`, the ADR-0052 §5 pointer pair, text on both halves.

### D8. Nested filters

**Open point 3: where at-rest nested filters are refused, and FF1d's scope.**

- **The refusal.** `ui/packages/app-shell/src/views/viewFilterFold.ts:206` (in `foldFilterGroupToSpecRules`): `if (isGroupLike(condition)) return { ok: false, reason: 'nested_group' }`, surfaced through the key `console.objectView.filterNestedNotSavable` (`:235`). It is the fold from the console's filter-builder group to the **`ViewFilter`** at-rest form. It refuses rather than write something that returns a different set, because `ViewFilter` has no nested representation: one AND list plus one flat any-of group (`ViewFilterOrGroupSchema`, "a group cannot hold a group", `view.zod.ts:1189-1215`), a `strictObject` carried by many surfaces (`view.zod.ts:796`).
- **What FF1d is, and what moves to FF1b.** The folder's at-rest `filter` is a `FilterCondition`, which nests to any depth (`filter.zod.ts:2231-2262`). So the data layer needs nothing for nesting. From FF1a on, a nested filter can exist in the store (declared, or written through the API), and FF1b's tree, "edit filter" and "Save as folder" run on the existing flat builder. **So the read-only display belongs in FF1b**: a folder whose filter the builder cannot represent is shown read-only with a readable summary, its "edit filter" action is disabled, and it is never flattened or rewritten by an edit of anything else. That guard ships with the first console release. FF1d is the rest of the **console-side** change: a second, lossless fold from the builder group to a `FilterCondition` and back, used by folders (and the folder editor), and a builder that renders and edits nested groups. `viewFilterFold` keeps refusing for the `ViewFilter` carrier. **FF1d does not widen `ViewFilterSchema`**: that strict schema is carried by every `listViews` entry, tab and overlay, and widening it moves every carrier; the cost is out of proportion to a folder's need. Personal views stay flat; FF-AC11 says the folder holds `(A AND (B OR C)) AND NOT D` and round-trips, and a personal view is not a folder.
- **Why FF1d is not on a consuming package's path.** A package declares its folders as metadata. A declared folder's `filter` is a `FilterCondition` (D4), validated and evaluated by the engine as it is, so a declared nested folder works from FF1a with no console builder change. The builder is how a *user* authors a nested filter, which no package needs in order to ship its predefined folders.
- **Consequence for a consuming package.** Holding nested-group folders back until the builder exists would be right only if a declared filter could not nest. With D4 it can. This record therefore moves the **declared half** of FF-AC11 into FF1a (a red test: a declared folder with `{$and: [A, {$or: [B, C]}, {$not: D}]}` lists the same records as the query engine) and the **read-only display** into FF1b. A package may declare nested folders once FF1a and FF1b have landed. FF1d keeps the builder and the round trip.

### D9. The four recorded cuts

**Cut 1. A shared view becomes a dynamic folder. Confirmed, with two sharpenings.** Creatio has no separate shared-view object; "Save filter" makes a dynamic folder. The fork has no shared-view concept either: an admin-authored view is view *metadata* with no owner and no per-role grants. One object (`sys_list_folder`) with grants is the smaller model. Sharpenings: (a) "Share my view" from a personal view **snapshots** the view's filter and columns into a new dynamic folder (a copy, not a live link), because `sys_personal_view` is owner-only by design and a live link would let a folder read a row its readers cannot (`sys-personal-view.object.ts:84-88`); (b) a personal view's flat `ViewFilter` converts to a `FilterCondition` through the existing lowering, and a view whose filter does not convert is refused by name. The personal view's search term and chips are not saved by the view (`views.mdx` states it), so neither are they by the folder. `sys_personal_view` is unchanged.

**Cut 2. Creatio's delete grant maps to edit. Confirmed.** ADR-0111 D3 keeps delete with the owner, a capability holder and admins; `buildWriteFilter` for `delete` answers the owner match alone (`sharing-service.ts` write scope, ADR-0155 Context). The cost is stated: a non-owner who held Creatio's delete operation on a folder holds edit here (rename, re-filter, move, edit members) and cannot delete. In the live tenant every shipped folder grants delete to All employees; declared folders are code, so the loss lands on user folders only, and an admin may delete. Giving a share a delete verb would reopen ADR-0111's P1 defect; this record does not.

**Cut 3. Aggregation conditions become summary fields. Confirmed, with a test that must pass.** The query language has no related-record operator, and an engine "exists or count" leaf is a later fork ADR. A package expresses "customers without leads" by declaring a `summary` field on the account (count of leads) and filtering on `lead_count = 0`. This holds because a `summary` is a **stored** roll-up column (column creation, `sql-driver-column-creation.ts:568,964`), so every driver filters it like a column. FF1a's red test proves it through the list door on `ff_fixture_account.lead_count`. If that test fails, the cut's premise fails, and this record is reopened rather than worked around. Stated limits: a roll-up lags until the child write lands (it is recomputed on write), a user cannot build an ad-hoc aggregation in the console, and a disabled package's summary is withheld, and stale until the enable-time recompute (`summary-enable-refresh.ts:4-32` documents that hole). The red test also covers a child that moves from one parent to another (both recompute), a child's delete and soft-delete, bulk and predicate writes, and a summary with its own `summaryOperations.filter`, which is how "leads where qualified account = 0" is expressed.

**Cut 4. FolderTree, the email folders, LookupFolder are out. Confirmed.** Also out, recorded: the Catalogue kind (a consuming package decides whether it needs it, and raises it if so) and tags. `FolderTree` is a cross-section tree of filters on any entity; no section's profile depends on it. The three email kinds are mail-client internals. `LookupFolder` (44 live rows) groups lookup *pages*, not records, so it belongs to the lookup page, not to list folders. The `Favorites` folder type is not a kind: it is D10.

### D10. Favourites

A per-user star on any readable folder, stored server-side in `sys_user_preference` under key `list.folder.favorites.<object>` (a list of folder ids; declared folders by their `pkg:` id), so it follows the user across browsers, unlike the view pin (`list.view.pinned`, per browser). The tree shows a Favourites group at the top. A declared folder with `favorite: true` starts starred until the user unstars it (the per-user list records an explicit unstar). A star on a folder that later becomes unreadable is ignored on read and pruned on the next write. Views' own favourites and pins do not change.

### D11. The console

FF1b: a tree panel (toolbar toggle, "All", Favourites, search, hide), selection through `?folder=` in the URL, "Save as folder" in the filter panel, "Share my view", the context menu (new dynamic, new static, rename, edit filter, move, copy, delete, set up access rights), and the access-rights dialog with a principal picker per D1. Every action is offered only when the caller's access allows it. Strings are localised: en and uk in the fork, ru as locale coverage follows.

## Acceptance criteria to slices

| AC | Where it is proven |
|---|---|
| FF-AC1 dynamic folder from the filter | FF1a (API), FF1b (the "Save as folder" control) |
| FF-AC2 private by default | FF1a |
| FF-AC3 grants (team, position, root unit, revoke, membership move) | FF1a, with D3's proofs; the console dialog in FF1b |
| FF-AC4 records stay under RLS | FF1a (dynamic), FF1c0 and FF1c (static) |
| FF-AC5 nesting and the tree | FF1a (parent, cycle, subtree delete), FF1b (the tree, `?folder=`, the read-only display of a filter the builder cannot represent) |
| FF-AC6 folder actions | FF1b (dynamic), FF1c (static) |
| FF-AC7 favourites | FF1a (API), FF1b (the group) |
| FF-AC8 package folders | FF1a (union read, translation, the override object and its hide, user folder under a declared one); FF1b (Hide and Rename for an admin) |
| FF-AC9 static folders | FF1c0 (the leaf) and FF1c (members, lifecycle, console) |
| FF-AC10 API parity | FF1a (dynamic), FF1c (static); a consuming package proves it against its own declaration |
| FF-AC11 nested filters | the declared half in FF1a; the read-only display in FF1b; the builder and round trip in FF1d (D8) |
| FF-AC12 nothing else moves | FF1a (server), FF1b (UI) |

## Questions for the operator

**Q1. When a static folder lists its records, does the database also check which organization each membership row belongs to?** — **DECIDED by the operator, 2026-12-11: YES.** The member lookup carries the reader's organization fence, in the leaf and in the capped contingency alike.
A static folder is a hand-picked list of records, found with one database lookup. The question is whether that lookup is fenced to the reader's organization, as every other read is.
- *Yes (recommended).* A defect elsewhere can never show another organization's membership rows. It costs one extra condition.
- *No.* It would match how the sharing feature's own lookup was ruled, for compatibility; nothing here needs that compatibility, and it saves nothing.

**Q2. For static folders, do we build a new permanent engine feature (the membership leaf), or start with a capped list that refuses folders that are too big?** — **DECIDED by the operator, 2026-12-11: the full engine feature, the `FolderMemberIds` leaf with no size cap.**
- *Context.* The size measurement found 0 members in every static folder in every section, so there was no size evidence against either choice.
- *The engine feature (chosen).* No size limit, and the clean answer. It is a further feature of a kind the engine's own rules treat as a major decision, and it relies on a shared mechanism that two earlier decisions describe but nobody has built. FF1c0 limits that work to what this leaf needs.
- *The capped list (not chosen).* Kept as a documented alternative in D6; it is not built and nothing depends on it.

**Q3. May predefined folders whose filters have groups inside groups ship earlier than the console's filter builder?** — **DECIDED by the operator, 2026-12-11: YES, on the condition below.** Nested declared folders ship in FF1a; FF1b must show a nested folder read-only and never flatten it, and FF1b is not accepted without that guard (FF-AC5, FF-AC11).
The server already understands nested filters, so a package can declare them now. Only the screen where a *user* builds one needs the later work (FF1d).
- *Yes (recommended), on one condition:* the first console release (FF1b) must show such a folder read-only instead of breaking or flattening it. More predefined folders can ship from the first section on.
- *No.* Those folders wait for FF1d.

## Consequences

- **Gains.** A section's folder set is declared, tested and upgraded as code; a user saves, nests, shares and stars folders; the grants stay correct through team, position and unit changes by an extension of three existing modules, with no cap and no rule storm.
- **Costs.** Three platform objects, a metadata type, a materialiser and its recompute extension, a leaf, a console tree and the filter-builder change. A further leaf is a Tier H decision. A non-owner cannot delete a shared folder (Cut 2). A declared folder's access is judged at read time, per request, over a short list.
- **Unchanged.** `sys_personal_view`, `listViews`, view pins and favourites, the sharing rule recompute for rules, the `ViewFilter` carrier, every object without folders (FF-AC12).

## Alternatives considered

- **A folder grant as a sharing rule.** Rejected in D3: the 1000 cap, the per-write O(rules), the rebind per rule write, the orphan sweep.
- **A read scope on `sys_list_folder` that joins grants to membership at read time.** It needs another semi-join leaf over three tables (grants, teams, units) and recomputes graph expansion on every list. Rejected: it is a larger Tier H decision than D6 for the less common read.
- **Static membership as a multi-valued column on each record.** It adds a field to every object that has folders, makes the column writable by anyone who edits the record, and breaks per-user folders (membership is the folder's, not the record's). Rejected.
- **A capped id list.** The objection ADR-0155 ② records. Weighed and not adopted; described as the documented alternative in D6.
- **A general engine "exists in a related table" leaf**, which would serve static membership and the aggregation conditions of Cut 3 alike. It was weighed. It is a larger Tier H decision than either use needs now, so it is not taken here and stays a later record.
- **Widening `ViewFilterSchema` to nest.** Rejected in D8.
- **Storing declared folders as rows.** It makes shipped folders deletable and non-upgradable, and needs a seeder with provenance (`managed_by`, `customized`) that D5 avoids by reading the registry. Rejected.

## Open items (not blocking acceptance; each is read on its slice)

- **O1.** The leaf's public name (`FolderMemberIds` is provisional).
- **O2.** The list door's handler, to be located in `rest-server.ts` at FF1a (a `folder=` parameter beside the existing list query reads); the engine-level helper that composes the folder condition belongs in `objectql`.
- **O3.** Closed: the static-folder size measurement found 0 members in every static folder (D6, Q2).
- **O4.** Whether `view_config` carries grouping as well as columns and sort, read against the `ListView` subset at FF1a.
- **O5.** `unit_and_subordinates` for "All employees" needs a root business unit, and reaches only users who belong to some unit of the tree. An organization with no root reads a declared folder's default (every member of the organization) per D5, and a user folder's "All employees" grant is refused naming the missing root. A user with no unit membership is missed: FF1a either states the invariant that every member lands in the tree, or adds an `organization` principal. FF1a decides, and the wording.
- **O6.** The expiry of a `valid_until` position holder is not event-driven (D3); FF1a documents it and does not change the recompute.

## Execution plan (after acceptance)

Slices, each test-first with the acceptance test written red and recorded before the code, and each with its own review:

- **FF1a**: folders, grants and their materialiser, the override object, `listFolders`, the `folder=` door for dynamic folders, favourites (server and API).
- **FF1b**: the folder tree in the console, including the read-only display of a filter the builder cannot represent.
- **FF1c0**: the leaf and the narrow seam of D6, with evaluators and conformance case. Q2 is decided; it carries only the seam the leaf needs.
- **FF1c**: static folders: members, lifecycle, console actions (on FF1c0).
- **FF1d**: the nested filter builder and the lossless fold; may run beside FF1b and FF1c.

The record is accepted, so the cards may now be cut.
