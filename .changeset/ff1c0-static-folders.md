---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/driver-sql': minor
'@objectstack/driver-memory': minor
'@objectstack/platform-objects': minor
'@objectstack/plugin-sharing': minor
'@objectstack/plugin-security': minor
'@objectstack/cli': patch
---

feat(list-folders): static folders and their engine leaf — `FolderMemberIds`, `sys_list_folder_member`, and `folder=` for a static folder (ADR-0159 D6, slice FF1c0)

Clause-②: yes (widening) — a new engine-internal comparand `FolderMemberIds` (no authorable spelling: no operator, no CEL function, a symbol-keyed brand JSON cannot carry), a new platform object, four new routes under `/api/v1/list-folders/:id/members`; no accept set narrows, `folder=` of a static folder answered 501 until now and answers its members, and a request with no `folder` is exactly the request it was

A static folder lists hand-picked records. `GET /api/v1/data/:object?folder=<static id>` composes `{ id: { $in: FolderMemberIds.of({ object, folder, reader }) } }`, which the SQL-family drivers compile to ONE statement, `id IN (SELECT record_id FROM sys_list_folder_member WHERE folder = ? AND object_name = ? AND record_id IS NOT NULL AND record_id <> '')`, carrying the reader's organization fence on the member table (operator ruling Q1) and binding a fixed handful of parameters whatever the membership size (no size cap, operator ruling Q2). `driver-memory` evaluates it by a member set hashed once per query. `find`, `count` and `aggregate` agree by construction. The folder narrows and never widens: the object's own RLS and sharing scope still apply.

The leaf is Tier H and read-only. The engine admits it only as the `$in` comparand of `id` on the object it names, in the `where` of `find`, `findOne`, `count` or `aggregate`, and refuses every other place (a write verb, a `having`, an aggregation filter, another field, a nested relation, another object) with `INTERNAL_ERROR` / 500 before any driver is asked; an unbranded copy (JSON, structured clone, a spread) is `INVALID_FILTER` / 400, never dropped and never read as an empty list. The reader must be the caller (or the caller's delegator; a system context is exempt), and the listed object must share a datasource with `sys_list_folder_member`. A driver that cannot evaluate the leaf (`driver-mongodb`, `driver-odata`, Turso's remote transport, the engine's in-memory fallback) refuses it with ADR-0139 D3's envelope, once-logged per instance; dynamic folders keep working on those drivers.

`sys_list_folder_member` (`folder` text, `object_name`, `record_id`, unique per organization on the triple; a member row grants nothing on the record). Members are written through `POST /api/v1/list-folders/:id/members` (idempotent; the records must be ones the caller can read), `POST .../members/remove`, `DELETE .../members/:recordId` and read through `GET .../members`: the folder's owner or an `edit` grantee adds and removes, a read-only grantee cannot (403), a folder the caller cannot read is 404. A deleted record leaves a static folder's list at once, and a restore from the recycle bin lists it again (the member row stays while the record is held by the bin); a permanent delete, a purge or an emptied bin removes the row, deleting the folder removes its members, and a boot sweep reclaims the rest.

Known limits, stated: a record deleted as a cascaded detail of a master of ANOTHER object loses its membership when it is deleted (the bin is asked per object); the leaf is refused, not composed, inside a composed `ReadableIds` scope (no producer exists); no boot-time registration check for the member table, no analytics compile (both are ADR-0155's); the console actions ("Add to folder", "Include selected records", "Remove from folder", "New static folder") are FF1c.
