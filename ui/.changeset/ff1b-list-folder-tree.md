---
'@object-ui/app-shell': minor
'@object-ui/plugin-list': minor
'@object-ui/data-objectstack': minor
'@object-ui/types': minor
'@object-ui/i18n': minor
---

Clause-②: yes
Metadata-protocol: none

The list gets a folder tree (ADR-0159, slice FF1b). When the server serves the reader list folders for an object, a toolbar toggle opens a panel with All, Favourites and the folders nested in label order; it searches and hides, and Add creates a dynamic folder. Selecting a folder writes `?folder=<id>` and the list's reads carry it (`QueryParams.folder`, sent as `folder=<id>` on the list door, count read included), so the list is the folder's records under the reader's own filters and record scope. The folder menu offers only the actions the server lists for the reader: New folder here, Rename, Edit filter, Move to, Copy, Access rights, Hide (declared folders, administrators), Star and Delete. A folder whose condition the flat Filter builder cannot hold shows a summary and cannot be edited; it is never flattened. The Filter panel gains "Save as folder" (`ListView`'s optional `onSaveAsFolder`), a personal view gains "Share my view" (a snapshot into a dynamic folder), and the access-rights dialog adds, changes and revokes grants with a principal picker over the sharing rules' recipient kinds. An object with no folders, or a server without the folder door, renders as before. Strings ship in all twelve packs.
