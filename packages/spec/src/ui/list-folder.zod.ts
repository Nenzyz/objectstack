// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D4] `listFolders` — the predefined list folders a package declares
 * for one object, keyed per object beside `listViews` on the view container.
 *
 * A declared folder is metadata, not a row (D5): the folder service reads it
 * from the registry and serves it with the caller's own `sys_list_folder`
 * rows. Its filter is a {@link FilterCondition}, which nests to any depth
 * (`$and` / `$or` / `$not`), so a package may declare a nested folder without
 * the console's filter builder knowing how to draw one (D8).
 *
 * What this module judges is what the declaration alone can say: the key
 * grammar, kind against filter, the parent chain (same object, exists, no
 * cycle), and the access list's shape. What it cannot judge — that the filter's
 * fields exist on the object, that an operator suits a field's type — needs the
 * object, and is the loader's (`@objectstack/plugin-sharing`'s folder
 * validation), which names the offending field.
 */

import { z } from 'zod';
import { FilterConditionSchema } from '../data/filter.zod';
import { I18nLabelSchema } from './i18n.zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';

/** The recipient kinds a folder grant (declared or stored) may name (ADR-0159 D1). */
export const LIST_FOLDER_PRINCIPAL_TYPES = [
  'user',
  'team',
  'business_unit',
  'unit_and_subordinates',
  'position',
] as const;
export type ListFolderPrincipalType = (typeof LIST_FOLDER_PRINCIPAL_TYPES)[number];

/** A folder grant never carries a delete verb (ADR-0159 D9 Cut 2, ADR-0111 D3). */
export const LIST_FOLDER_ACCESS_LEVELS = ['read', 'edit'] as const;
export type ListFolderAccessLevel = (typeof LIST_FOLDER_ACCESS_LEVELS)[number];

export const LIST_FOLDER_KINDS = ['dynamic', 'static'] as const;
export type ListFolderKind = (typeof LIST_FOLDER_KINDS)[number];

/** A declared folder's key: it ends up inside an id (`pkg:<package>:<object>:<key>`), so no `:`. */
const LIST_FOLDER_KEY = /^[a-z][a-z0-9_]*$/;

/** One principal of a declared folder's `access` list. */
export const ListFolderAccessEntrySchema = lazySchema(() => strictObject({
  surface: 'this list-folder access entry',
  history: 'ADR-0159 D1 — principal_type, principal and access, as a stored sys_list_folder_grant row.',
}, {
  principal_type: z.enum(LIST_FOLDER_PRINCIPAL_TYPES).describe('Who the grant names. `unit_and_subordinates` is a business unit and its whole subtree.'),
  principal: z.string().min(1).describe('The principal: a user id, a team id, a business-unit id, a position name.'),
  access: z.enum(LIST_FOLDER_ACCESS_LEVELS).describe('`read` lists the folder; `edit` also renames, re-filters and moves a user folder. A declared folder is never edited by a grant; `edit` on it means member edits of a static folder only.'),
}));

/** The list configuration a folder carries: columns and sort (ADR-0159 O4, decided at FF1a). */
export const ListFolderViewConfigSchema = lazySchema(() => strictObject({
  surface: 'this list-folder view_config',
  history: 'ADR-0159 O4 — columns and sort only; grouping stays a list view concern.',
}, {
  columns: z.array(z.string().min(1)).optional().describe('Fields shown, in order.'),
  sort: z.array(z.strictObject({
    field: z.string().min(1),
    order: z.enum(['asc', 'desc']),
  })).optional().describe('Sort clauses, in order.'),
}));

/** One declared folder. */
export const ListFolderSchema = lazySchema(() => strictObject({
  surface: 'this list folder',
  history: 'ADR-0159 D4 — label, parent, kind, filter, view_config, access, favorite.',
}, {
  label: I18nLabelSchema.describe('The folder name; translatable through the package bundle.'),
  description: z.string().optional(),
  parent: z.string().optional().describe('The key of another folder of the same object. A tree is a grouping: selecting a parent applies only its own condition.'),
  kind: z.enum(LIST_FOLDER_KINDS).default('dynamic').describe('`dynamic`: a saved filter, evaluated at read time. `static`: hand-picked records (ships empty).'),
  filter: FilterConditionSchema.optional().describe('A FilterCondition, nesting to any depth. Required for `dynamic`, refused for `static`.'),
  view_config: ListFolderViewConfigSchema.optional(),
  access: z.array(ListFolderAccessEntrySchema).optional().describe('Absent: `read` for every member of the organization.'),
  favorite: z.boolean().optional().describe('Starred by default, until the user unstars it.'),
}).superRefine((folder, ctx) => {
  if (folder.kind === 'dynamic' && folder.filter === undefined) {
    ctx.addIssue({ code: 'custom', path: ['filter'], message: 'A dynamic folder needs a `filter`; a folder with no condition is not a folder. For hand-picked records declare `kind: \'static\'`.' });
  }
  if (folder.kind === 'static' && folder.filter !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['filter'], message: 'A static folder lists hand-picked records and carries no `filter`. Drop it, or declare `kind: \'dynamic\'`.' });
  }
}));

/** The folders of one object: a record keyed by folder key, judged as a set. */
export const ListFoldersSchema = lazySchema(() => z.record(z.string(), ListFolderSchema).superRefine((folders, ctx) => {
  const keys = Object.keys(folders);
  for (const key of keys) {
    if (!LIST_FOLDER_KEY.test(key)) {
      ctx.addIssue({ code: 'custom', path: [key], message: `The folder key '${key}' must be lowercase snake_case (letters, digits, underscore): it is part of the folder's id.` });
    }
  }
  for (const key of keys) {
    const parent = folders[key]?.parent;
    if (parent === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(folders, parent)) {
      ctx.addIssue({ code: 'custom', path: [key, 'parent'], message: `The folder '${key}' names the parent '${parent}', which is not a folder of this object. A parent is another key of the same \`listFolders\` record.` });
    }
  }
  // A cycle: walk each chain; a revisit is a loop.
  for (const key of keys) {
    const seen = new Set<string>([key]);
    let cursor = folders[key]?.parent;
    while (cursor !== undefined && Object.prototype.hasOwnProperty.call(folders, cursor)) {
      if (seen.has(cursor)) {
        ctx.addIssue({ code: 'custom', path: [key, 'parent'], message: `The folder '${key}' is its own ancestor (${[...seen, cursor].join(' → ')}). Folders nest as a tree; break the loop.` });
        break;
      }
      seen.add(cursor);
      cursor = folders[cursor]?.parent;
    }
  }
}));

export type ListFolder = z.infer<typeof ListFolderSchema>;
export type ListFolderAccessEntry = z.infer<typeof ListFolderAccessEntrySchema>;
export type ListFolderViewConfig = z.infer<typeof ListFolderViewConfigSchema>;
export type ListFolders = Record<string, ListFolder>;

const DECLARED_PREFIX = 'pkg:';

/** A declared folder's id: `pkg:<package>:<object>:<key>`. A stored folder's id never starts with `pkg:`. */
export function declaredListFolderId(packageId: string, object: string, key: string): string {
  return `${DECLARED_PREFIX}${packageId}:${object}:${key}`;
}

/** The parts of a declared folder id, or `undefined` for a stored folder's id. */
export function listFolderKeyOf(id: string): { packageId: string; object: string; key: string } | undefined {
  if (!id.startsWith(DECLARED_PREFIX)) return undefined;
  // package ids may contain dots, never ':'; object and key never contain ':'.
  const parts = id.slice(DECLARED_PREFIX.length).split(':');
  if (parts.length !== 3 || parts.some((p) => p === '')) return undefined;
  return { packageId: parts[0]!, object: parts[1]!, key: parts[2]! };
}
