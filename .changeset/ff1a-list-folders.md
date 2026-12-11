---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
'@objectstack/plugin-sharing': minor
'@objectstack/plugin-security': minor
'@objectstack/rest': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

feat(list-folders): list folders on the server — dynamic folders, sharing grants, package-declared `listFolders`, favourites, and the `folder=` list door (ADR-0159, slice FF1a)

Clause-②: yes (widening) — a new metadata key `listFolders` on the view container, three new platform objects, one new share source (`list_folder`), one new capability (`manage_list_folders`), one new query parameter (`folder`) on the two data list doors, three new routes under `/api/v1/list-folders`; no accept set narrows, and a request with no `folder` is exactly the request it was
Metadata-protocol: `findData` takes an optional `folderScope` on the request wrapper (set only by the REST door, never read from `query` or the body)

A user saves a **dynamic folder** (a saved `FilterCondition`, nesting to any depth) and shares it by **grants**: to a user, a team, a business unit, a unit with its subordinates, or a position, at `read` or `edit` (never delete: ADR-0111 D3). A grant materialises into per-user `sys_record_share` rows of the new source `list_folder`, through its own materialiser rather than a sharing rule; the position/team recompute and the business-unit recompute take the grants naming the written recipient as a second input, so a member who joins or leaves a team, position or unit gains or loses the folder (the business-unit gain is queued, the loss is immediate; a position holder's `valid_until` passing is not a write and stays eventually consistent, as it is for rules).

A package declares predefined folders as `listFolders` beside `listViews` on the view container (parent, kind, a nested filter, `access`, `favorite`, an inline locale-map label). Declared folders are read from the registry, never stored; access is judged at read time; an administrator hides or relabels one through `sys_list_folder_override` (no filter column, and only a `manage_list_folders` holder writes it). A user folder may sit under a declared folder.

`GET /api/v1/data/:object?folder=<id>` and `POST /api/v1/data/:object/query?folder=<id>` narrow a list to a folder the caller can read (404 otherwise, the answer of an id that does not exist; 400 for another object's folder; 501 for a static folder until its engine leaf lands). The server composes the condition as the caller and ANDs it with the request's own filter, RLS and sharing scope: a folder narrows, never widens. The dispatcher's `/data/:object` refuses `folder` by name (501). `GET /api/v1/list-folders?object=`, `POST /api/v1/list-folders/:id/favorite` and `.../copy` serve the caller's tree, per-user favourites (server-side, `list.folder.favorites.<object>`) and private copies. The member baseline carries no delete bit (the `everyone` anchor never does), so a folder and a grant are deleted through the owner's doors, `DELETE /api/v1/list-folders/:id` (the subtree goes with it; a subtree holding another user's folder is refused naming it) and `DELETE /api/v1/list-folders/:id/grants/:grantId`. A manual record share on a folder is refused: the grant table is the one door.

Known limits, stated: static folders (`kind: 'static'`) are declared and stored but their members and the membership leaf are FF1c; the console tree is FF1b; folder labels resolve from the declared inline locale map (a translation-bundle group for folders is a later addition).

Known bounds, also stated: a failed grant reconcile or revoke inside a write hook is logged and does not fail the operator's write, so the shares of that grant can lag until it is saved again or the boot sweep runs (the sharing rules' own documented behaviour); the declared-folder access check runs one expander query per declared folder per access entry on each tree request; the business-unit recompute reads every unit grant per unit-graph write (O(all grants), correct, and the rules' own pattern).
