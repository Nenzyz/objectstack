// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * List folders in the console (ADR-0159 D11, FF1b): the pure half, the doors,
 * and the one hook the list page reads them through.
 *
 * A folder is a saved condition on one object's list, shown in a tree beside
 * the list. The server owns what a folder is and who may use it (ADR-0159 D1
 * to D5); this module owns how the console reads and writes it:
 *
 * - **read**: `GET /api/v1/list-folders?object=<name>`. The answer is the
 *   reader's whole tree, declared and stored folders as one flat list, each
 *   carrying the reader's `access` and the `actions` that access allows. The
 *   console offers an action only when it is listed (FF-AC6).
 * - **write**: the doors the server offers for each act. A folder's rows are
 *   written through the data API (`sys_list_folder`: create, rename, re-filter,
 *   move), deleted through the owner's own-row door
 *   (`DELETE /api/v1/list-folders/:id`), copied and starred through their
 *   doors. A declared folder's admin hide is a row of
 *   `sys_list_folder_override`. Never the data API's delete: the member
 *   baseline grants none.
 * - **select**: `?folder=<id>`. The list's reads then carry `folder=<id>`
 *   ({@link withFolder}); the server composes the folder's condition with the
 *   reader's own filters and record scope. The folder narrows, never widens.
 *
 * A reader the server gives no folders (the door absent, refused, or a tree
 * that is empty) gets none of it: no toggle, no panel, no parameter on a read
 * (FF-AC12). That is not an error and nothing is drawn about it.
 *
 * ADR-0159 D8 / Q3: a stored condition the flat Filter builder cannot hold
 * (a group inside a group, `$not`, an operator the builder lacks) is shown
 * read-only with a readable summary ({@link describeCondition}); it is never
 * flattened, and no action here rewrites a folder's filter except an explicit
 * "Edit filter" on a condition {@link conditionToBuilderGroup} can hold.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { toFilterNode } from '@object-ui/core';
import { parseFilterAST } from '@objectstack/spec/data';
import type { DataSource, QueryParams } from '@object-ui/types';
import { foldFilterGroupToSpecRules, type FilterFoldRefusal } from './viewFilterFold.js';

/** The objects a folder, its grants and the admin's hide are rows of. */
export const LIST_FOLDER_OBJECT = 'sys_list_folder';
export const LIST_FOLDER_GRANT_OBJECT = 'sys_list_folder_grant';
export const LIST_FOLDER_OVERRIDE_OBJECT = 'sys_list_folder_override';

/** The doors (`plugin-sharing`'s `list-folder-routes.ts`). */
export const LIST_FOLDERS_PATH = '/api/v1/list-folders';

/** The search parameter that names the selected folder. */
export const FOLDER_URL_PARAM = 'folder';

export type ListFolderAction = 'rename' | 'refilter' | 'move' | 'delete' | 'share' | 'copy' | 'hide' | 'members';

/** One folder as the list door serves it. */
export interface ListFolder {
  id: string;
  label: string;
  /** The parent's id; `null` at the top level (a parent the reader cannot read reads as the top level). */
  parent: string | null;
  kind: 'dynamic' | 'static';
  /** Shipped by a package: read-only to a non-admin, never a row. */
  declared: boolean;
  access: 'owner' | 'edit' | 'read';
  /** What the reader may do to it; an action is offered only when listed. */
  actions: ListFolderAction[];
  favorite: boolean;
  /** A `FilterCondition`; dynamic folders only. */
  filter?: unknown;
  view_config?: unknown;
  description?: string;
  owner_id?: string;
}

export interface FolderTreeNode {
  folder: ListFolder;
  children: FolderTreeNode[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const ACCESS_LEVELS = new Set(['owner', 'edit', 'read']);

/** The folders of a list-door answer; anything that is not a folder is dropped. */
export function readFolderRows(body: unknown): ListFolder[] {
  const data = isRecord(body) ? body.data : undefined;
  const rows = isRecord(data) ? data.folders : undefined;
  if (!Array.isArray(rows)) return [];
  const folders: ListFolder[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id || typeof row.label !== 'string') continue;
    folders.push({
      id: row.id,
      label: row.label,
      parent: typeof row.parent === 'string' && row.parent ? row.parent : null,
      kind: row.kind === 'static' ? 'static' : 'dynamic',
      declared: row.declared === true,
      access: ACCESS_LEVELS.has(String(row.access)) ? (row.access as ListFolder['access']) : 'read',
      actions: Array.isArray(row.actions) ? (row.actions.filter((a) => typeof a === 'string') as ListFolderAction[]) : [],
      favorite: row.favorite === true,
      ...(row.filter !== undefined ? { filter: row.filter } : {}),
      ...(row.view_config !== undefined ? { view_config: row.view_config } : {}),
      ...(typeof row.description === 'string' ? { description: row.description } : {}),
      ...(typeof row.owner_id === 'string' ? { owner_id: row.owner_id } : {}),
    });
  }
  return folders;
}

/** Whether the server listed `action` for the reader on `folder`. */
export function folderMayDo(folder: ListFolder, action: ListFolderAction): boolean {
  return folder.actions.includes(action);
}

/**
 * May a new or moved folder sit under this one? A declared folder takes children
 * (ADR-0159 D1); a stored one only from a reader who may change it, which the
 * server's `actions` say (a parent the caller cannot change is refused).
 */
export function folderMayParent(folder: ListFolder): boolean {
  return folder.declared || folderMayDo(folder, 'rename') || folderMayDo(folder, 'move');
}

/**
 * Does `folder` take hand-picked records from this reader (ADR-0159 D6, FF-AC9)?
 * A static folder, and only when the server listed `members` for the reader
 * (its owner, or an `edit` grantee). A dynamic folder lists by its filter and
 * never takes members, whatever else was listed.
 */
export function folderTakesMembers(folder: ListFolder): boolean {
  return folder.kind === 'static' && folderMayDo(folder, 'members');
}

/** The folders "Add to folder" offers: those that take members, in label order. */
export function memberTargets(folders: readonly ListFolder[]): ListFolder[] {
  return folders.filter(folderTakesMembers).sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

/** The member doors of one folder (`plugin-sharing`'s `list-folder-routes.ts`): where, and with what body. */
export function memberDoor(folderId: string, verb: 'add' | 'remove', recordIds: readonly string[]) {
  const ids = [...new Set(recordIds.filter((id) => typeof id === 'string' && id !== ''))];
  return {
    path: `/${encodeURIComponent(folderId)}/members${verb === 'remove' ? '/remove' : ''}`,
    method: 'POST' as const,
    body: { record_ids: ids },
  };
}

const byLabel = (a: ListFolder, b: ListFolder) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id);

/**
 * The flat list as a tree: nested by `parent`, siblings in label order. A
 * parent the reader cannot see puts the child at the top level, never under a
 * stub of it (ADR-0159 D5). A cycle in the data (the server refuses to store
 * one) cannot loop and loses no folder.
 */
export function buildFolderTree(folders: readonly ListFolder[]): FolderTreeNode[] {
  const ids = new Set(folders.map((f) => f.id));
  const childrenOf = new Map<string | null, ListFolder[]>();
  for (const f of folders) {
    const key = f.parent && f.parent !== f.id && ids.has(f.parent) ? f.parent : null;
    const list = childrenOf.get(key) ?? [];
    list.push(f);
    childrenOf.set(key, list);
  }
  const seen = new Set<string>();
  const grow = (list: ListFolder[] | undefined): FolderTreeNode[] =>
    [...(list ?? [])]
      .sort(byLabel)
      .filter((f) => !seen.has(f.id))
      .map((f) => {
        seen.add(f.id);
        return { folder: f, children: grow(childrenOf.get(f.id)) };
      });
  const roots = grow(childrenOf.get(null));
  // A cycle is reachable from no root: its members are shown at the top level.
  for (const f of [...folders].sort(byLabel)) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      roots.push({ folder: f, children: grow(childrenOf.get(f.id)) });
    }
  }
  return roots;
}

/** The starred folders, flat, in label order. */
export function favouriteFolders(folders: readonly ListFolder[]): ListFolder[] {
  return folders.filter((f) => f.favorite).sort(byLabel);
}

/** The tree narrowed to the folders whose label holds `term`, each with the folders that lead to it. */
export function searchFolderTree(nodes: readonly FolderTreeNode[], term: string): FolderTreeNode[] {
  const needle = term.trim().toLocaleLowerCase();
  if (!needle) return [...nodes];
  const keep = (list: readonly FolderTreeNode[]): FolderTreeNode[] => {
    const out: FolderTreeNode[] = [];
    for (const n of list) {
      const children = keep(n.children);
      if (children.length > 0 || n.folder.label.toLocaleLowerCase().includes(needle)) out.push({ folder: n.folder, children });
    }
    return out;
  };
  return keep(nodes);
}

/** The ids of a folder and everything beneath it: what "Move to" must not offer. */
export function subtreeIds(folders: readonly ListFolder[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parent && out.has(f.parent) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Why a Filter panel cannot become a folder's condition. */
export type FolderConditionRefusal = FilterFoldRefusal | 'empty' | 'unsupported';

/**
 * The Filter panel's group as a folder's `FilterCondition`, through the one
 * spec lowering the list's own reads use (never a second operator table). A
 * panel with no finished row is `empty`; a group the fold refuses is refused
 * by the fold's own reason.
 */
export function builderGroupToCondition(
  group: unknown,
): { ok: true; condition: Record<string, unknown> } | { ok: false; reason: FolderConditionRefusal } {
  const folded = foldFilterGroupToSpecRules(group);
  if (!folded.ok) return { ok: false, reason: folded.reason };
  return specRulesToCondition(folded.rules);
}

/** A view's `filter` (spec rules) as a folder's `FilterCondition`, through the same lowering. */
export function specRulesToCondition(
  rules: unknown,
): { ok: true; condition: Record<string, unknown> } | { ok: false; reason: FolderConditionRefusal } {
  if (!Array.isArray(rules) || rules.length === 0) return { ok: false, reason: 'empty' };
  try {
    const condition = parseFilterAST(toFilterNode(rules) as never);
    if (!isRecord(condition) || Object.keys(condition).length === 0) return { ok: false, reason: 'empty' };
    return { ok: true, condition };
  } catch {
    return { ok: false, reason: 'unsupported' };
  }
}

/** The `$` operators the flat builder holds, by the canonical row operator they are written from. */
const OPERATOR_OF_CONDITION: Record<string, string> = {
  $ne: 'not_equals',
  $gt: 'greater_than',
  $gte: 'greater_than_or_equal',
  $lt: 'less_than',
  $lte: 'less_than_or_equal',
  $in: 'in',
  $nin: 'not_in',
  $contains: 'contains',
  $notContains: 'not_contains',
  $icontains: 'icontains',
  $startsWith: 'starts_with',
  $endsWith: 'ends_with',
  $between: 'between',
};

interface FlatRule {
  field: string;
  operator: string;
  value?: unknown;
}

/** One field's entry of a condition as builder rows; `null` when the flat builder cannot hold it. */
function rulesOfField(field: string, spec: unknown): FlatRule[] | null {
  if (spec === null || spec === undefined) return null;
  if (Array.isArray(spec)) return null;
  if (!isRecord(spec)) return [{ field, operator: 'equals', value: spec }];
  const keys = Object.keys(spec);
  if (keys.length === 0 || !keys.every((k) => k.startsWith('$'))) return null;
  const rules: FlatRule[] = [];
  for (const key of keys) {
    const value = spec[key];
    if (key === '$eq') rules.push({ field, operator: 'equals', value });
    else if (key === '$empty' && typeof value === 'boolean') rules.push({ field, operator: value ? 'is_empty' : 'is_not_empty' });
    else if (key === '$null' && typeof value === 'boolean') rules.push({ field, operator: value ? 'is_null' : 'is_not_null' });
    else if (OPERATOR_OF_CONDITION[key]) rules.push({ field, operator: OPERATOR_OF_CONDITION[key], value });
    else return null;
  }
  return rules;
}

function rulesOfFieldMap(map: Record<string, unknown>): FlatRule[] | null {
  const rules: FlatRule[] = [];
  for (const [field, spec] of Object.entries(map)) {
    if (field.startsWith('$')) return null;
    const own = rulesOfField(field, spec);
    if (!own) return null;
    rules.push(...own);
  }
  return rules;
}

/**
 * A stored condition as rows of the flat Filter builder, the inverse of
 * {@link builderGroupToCondition}: field entries AND-ed, one `$and` of them, or
 * one `$or` of single entries. `null` for what the flat builder cannot hold (a
 * group inside a group, `$not`, a related-column path, an operator the builder
 * lacks): the folder is then read-only (ADR-0159 D8), never flattened.
 */
export function conditionToBuilderGroup(condition: unknown): FilterBuilderRowGroup | null {
  if (!isRecord(condition)) return null;
  const keys = Object.keys(condition);
  let logic: 'and' | 'or' = 'and';
  let rules: FlatRule[] | null;
  if (keys.length === 1 && keys[0] === '$and' && Array.isArray(condition.$and)) {
    rules = [];
    for (const part of condition.$and) {
      const own = isRecord(part) ? rulesOfFieldMap(part) : null;
      if (!own) return null;
      rules.push(...own);
    }
  } else if (keys.length === 1 && keys[0] === '$or' && Array.isArray(condition.$or)) {
    logic = 'or';
    rules = [];
    for (const part of condition.$or) {
      const own = isRecord(part) ? rulesOfFieldMap(part) : null;
      if (!own || own.length !== 1) return null;
      rules.push(...own);
    }
  } else {
    rules = rulesOfFieldMap(condition);
  }
  if (!rules || rules.length === 0) return null;
  return {
    id: 'root',
    logic,
    conditions: rules.map((r, i) => ({ id: `folder-${i}`, field: r.field, operator: r.operator, value: r.value }) as never),
  } as FilterBuilderRowGroup;
}

const SYMBOL_OF_CONDITION: Record<string, string> = {
  $ne: '≠', $gt: '>', $gte: '≥', $lt: '<', $lte: '≤', $eq: '=',
};

function describeField(field: string, spec: unknown): string {
  if (!isRecord(spec)) return `${field} = ${formatValue(spec)}`;
  const keys = Object.keys(spec);
  if (keys.length > 0 && keys.every((k) => !k.startsWith('$'))) {
    // A related column: `{ account: { type: 'a' } }`.
    return keys.map((k) => describeField(`${field}.${k}`, spec[k])).join(' AND ');
  }
  return keys
    .map((k) => {
      const v = spec[k];
      if (SYMBOL_OF_CONDITION[k]) return `${field} ${SYMBOL_OF_CONDITION[k]} ${formatValue(v)}`;
      if (k === '$empty') return `${field} ${v ? 'is empty' : 'is not empty'}`;
      if (k === '$null') return `${field} ${v ? 'is null' : 'is not null'}`;
      return `${field} ${k.slice(1)} ${formatValue(v)}`;
    })
    .join(' AND ');
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(formatValue).join(', ')}]`;
  if (isRecord(value)) return JSON.stringify(value);
  return String(value);
}

/** A condition in words, at any depth: what a read-only folder shows instead of the builder. */
export function describeCondition(condition: unknown): string {
  if (!isRecord(condition)) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(condition)) {
    if (key === '$and' && Array.isArray(value)) parts.push(value.map((v) => wrap(describeCondition(v), isGroup(v))).join(' AND '));
    else if (key === '$or' && Array.isArray(value)) parts.push(value.map((v) => wrap(describeCondition(v), isGroup(v))).join(' OR '));
    else if (key === '$not') parts.push(`NOT (${describeCondition(value)})`);
    else parts.push(describeField(key, value));
  }
  return parts.join(' AND ');
}

const isGroup = (v: unknown): boolean => isRecord(v) && (Object.keys(v).length > 1 || Object.keys(v).some((k) => k.startsWith('$')));
const wrap = (text: string, group: boolean): string => (group ? `(${text})` : text);

/**
 * The list's data source, narrowed to a folder: every read of `objectName`
 * carries `folder=<id>` (the server composes it, ADR-0159 D2). Anything else
 * the source does is the source's own. With no folder it is the source itself.
 */
export function withFolder(dataSource: DataSource, objectName: string, folderId: string | undefined): DataSource {
  if (!folderId) return dataSource;
  return new Proxy(dataSource as object, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop === 'find' && typeof value === 'function') {
        return (resource: string, params?: QueryParams) =>
          (value as (r: string, p?: QueryParams) => unknown).call(target, resource, resource === objectName ? { ...params, folder: folderId } : params);
      }
      if (prop === 'queryGroupHeaders' && typeof value === 'function') {
        // A grouped list's headers and counts are the folder's too (ADR-0159 D2). `aggregate` (charts) is not wrapped.
        return (resource: string, query: unknown, options?: Record<string, unknown>) =>
          (value as (...a: unknown[]) => unknown).call(
            target, resource, query, ...(resource === objectName ? [{ ...options, folder: folderId }] : options === undefined ? [] : [options]),
          );
      }
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as DataSource;
}

/** The server's own words for a refused door call, else its status. */
async function doorRefusal(res: Response): Promise<Error> {
  let message: string | undefined;
  try {
    const body: unknown = await res.json();
    const error = isRecord(body) ? body.error : undefined;
    if (isRecord(error) && typeof error.message === 'string') message = error.message;
    else if (isRecord(body) && typeof body.message === 'string') message = body.message;
  } catch {
    // No JSON body: the status says it.
  }
  return new Error(message ?? `HTTP ${res.status}`);
}

/** What a new dynamic folder is made of. */
export interface NewFolderInput {
  label: string;
  filter: Record<string, unknown>;
  parent?: string;
  view_config?: Record<string, unknown>;
}

/** What a members door reports (`added`/`already` on add, `removed` on remove). */
export interface MemberChange {
  added: number;
  already: number;
  removed: number;
}

export type ListFoldersStatus = 'off' | 'loading' | 'ready' | 'refused';

export interface ListFoldersApi {
  status: ListFoldersStatus;
  folders: ListFolder[];
  reload: () => void;
  /** Create a dynamic folder; resolves its id. */
  create: (input: NewFolderInput) => Promise<string | undefined>;
  /** Create a static folder (hand-picked records, no filter); resolves its id. */
  createStatic: (input: { label: string; parent?: string }) => Promise<string | undefined>;
  /** Add records to a static folder (idempotent: a record already in it stays one membership). */
  addMembers: (folderId: string, recordIds: readonly string[]) => Promise<MemberChange>;
  /** Remove records from a static folder. */
  removeMembers: (folderId: string, recordIds: readonly string[]) => Promise<MemberChange>;
  /** Rename a stored folder; a declared one takes the administrator's label override instead. */
  rename: (folder: ListFolder, label: string) => Promise<void>;
  setFilter: (id: string, filter: Record<string, unknown>) => Promise<void>;
  move: (id: string, parent: string | null) => Promise<void>;
  remove: (id: string) => Promise<void>;
  copy: (id: string) => Promise<void>;
  setFavorite: (id: string, starred: boolean) => Promise<void>;
  /** An administrator hides a declared folder (an override row; it has no filter column to edit). */
  hide: (id: string) => Promise<void>;
  deleteGrant: (folderId: string, grantId: string) => Promise<void>;
}

/**
 * The reader's folder tree of `objectName`, and the writes on it.
 *
 * Read once per object and reader, and again after each write (nothing else
 * writes the reader's folders from this page). A read the server refuses or
 * does not serve reads as `refused`: the feature is then absent, with no error
 * drawn (FF-AC12). Nothing is read without a signed-in reader.
 */
export function useListFolders({
  dataSource,
  objectName,
  userId,
}: {
  dataSource: DataSource;
  objectName: string | undefined;
  userId: string | undefined;
}): ListFoldersApi {
  const enabled = !!objectName && !!userId;
  const [generation, setGeneration] = useState(0);
  const scopeKey = enabled ? JSON.stringify([objectName, userId]) : '';
  const readKey = enabled ? JSON.stringify([objectName, userId, generation]) : '';
  const [read, setRead] = useState<{ scope: string; status: 'ready' | 'refused'; folders: ListFolder[] }>({
    scope: '',
    status: 'ready',
    folders: [],
  });
  const authFetch = useMemo(() => createAuthenticatedFetch({ sameOriginOnly: true }), []);
  const base = import.meta.env?.VITE_SERVER_URL || '';

  useEffect(() => {
    if (!readKey) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`${base}${LIST_FOLDERS_PATH}?object=${encodeURIComponent(objectName!)}`, { method: 'GET', credentials: 'include' });
        if (cancelled) return;
        if (!res || !res.ok) {
          setRead({ scope: scopeKey, status: 'refused', folders: [] });
          return;
        }
        const body: unknown = await res.json();
        if (!cancelled) setRead({ scope: scopeKey, status: 'ready', folders: readFolderRows(body) });
      } catch {
        // A door that cannot be reached is no folders, not an error on screen.
        if (!cancelled) setRead({ scope: scopeKey, status: 'refused', folders: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
    // `readKey` carries every input the read is keyed on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey]);

  const status: ListFoldersStatus = !enabled ? 'off' : read.scope === scopeKey ? read.status : 'loading';
  const folders = status === 'ready' ? read.folders : NO_FOLDERS;
  const reload = useCallback(() => setGeneration((g) => g + 1), []);

  const door = useCallback(
    async (path: string, init: { method: string; body?: unknown }) => {
      const res = await authFetch(`${base}${LIST_FOLDERS_PATH}${path}`, {
        method: init.method,
        credentials: 'include',
        ...(init.body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) } : {}),
      });
      if (!res.ok) throw await doorRefusal(res);
      const body: unknown = await res.json().catch(() => undefined);
      return isRecord(body) && isRecord(body.data) ? body.data : {};
    },
    [authFetch, base],
  );

  const memberWrite = useCallback(
    async (folderId: string, verb: 'add' | 'remove', recordIds: readonly string[]): Promise<MemberChange> => {
      const { path, method, body } = memberDoor(folderId, verb, recordIds);
      const out = await door(path, { method, body });
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      return { added: num(out.added), already: num(out.already), removed: num(out.removed) };
    },
    [door],
  );

  const create = useCallback<ListFoldersApi['create']>(
    async ({ label, filter, parent, view_config }) => {
      const created: { id?: unknown } | undefined = await dataSource.create(LIST_FOLDER_OBJECT, {
        object_name: objectName,
        label,
        kind: 'dynamic',
        ...(parent ? { parent } : {}),
        filter,
        ...(view_config ? { view_config } : {}),
      });
      const id = typeof created?.id === 'string' ? created.id : undefined;
      // The new folder shows at once (so the list can open on it), then the tree is read again.
      if (id) {
        const own: ListFolder = {
          id, label, parent: parent ?? null, kind: 'dynamic', declared: false, access: 'owner',
          actions: ['rename', 'refilter', 'move', 'delete', 'share', 'copy'], favorite: false, filter,
          ...(view_config ? { view_config } : {}),
        };
        setRead((prev) => (prev.scope === scopeKey && prev.status === 'ready' ? { ...prev, folders: [...prev.folders.filter((f) => f.id !== id), own] } : prev));
      }
      reload();
      return id;
    },
    [dataSource, objectName, reload, scopeKey],
  );
  const createStatic = useCallback<ListFoldersApi['createStatic']>(
    async ({ label, parent }) => {
      const created: { id?: unknown } | undefined = await dataSource.create(LIST_FOLDER_OBJECT, {
        object_name: objectName,
        label,
        kind: 'static',
        ...(parent ? { parent } : {}),
      });
      const id = typeof created?.id === 'string' ? created.id : undefined;
      if (id) {
        const own: ListFolder = {
          id, label, parent: parent ?? null, kind: 'static', declared: false, access: 'owner',
          actions: ['rename', 'move', 'delete', 'share', 'copy', 'members'], favorite: false,
        };
        setRead((prev) => (prev.scope === scopeKey && prev.status === 'ready' ? { ...prev, folders: [...prev.folders.filter((f) => f.id !== id), own] } : prev));
      }
      reload();
      return id;
    },
    [dataSource, objectName, reload, scopeKey],
  );
  const patch = useCallback(
    async (id: string, body: Record<string, unknown>) => {
      await dataSource.update(LIST_FOLDER_OBJECT, id, body);
      reload();
    },
    [dataSource, reload],
  );

  /** One override row per declared folder: written once, then updated (ADR-0159 D5). */
  const override = useCallback(
    async (id: string, body: Record<string, unknown>) => {
      const found: { data?: unknown } | undefined = await dataSource.find(LIST_FOLDER_OVERRIDE_OBJECT, { $filter: { folder: id }, $top: 1 });
      const existing = Array.isArray(found?.data) ? found.data.find((r) => isRecord(r) && r.folder === id && typeof r.id === 'string') : undefined;
      if (isRecord(existing)) await dataSource.update(LIST_FOLDER_OVERRIDE_OBJECT, existing.id as string, body);
      else await dataSource.create(LIST_FOLDER_OVERRIDE_OBJECT, { folder: id, ...body });
      reload();
    },
    [dataSource, reload],
  );

  return {
    status,
    folders,
    reload,
    create,
    createStatic,
    addMembers: (folderId, recordIds) => memberWrite(folderId, 'add', recordIds),
    removeMembers: (folderId, recordIds) => memberWrite(folderId, 'remove', recordIds),
    rename: (folder, label) => (folder.declared ? override(folder.id, { label_override: label }) : patch(folder.id, { label })),
    setFilter: (id, filter) => patch(id, { filter }),
    move: (id, parent) => patch(id, { parent }),
    remove: async (id) => {
      await door(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
      reload();
    },
    copy: async (id) => {
      await door(`/${encodeURIComponent(id)}/copy`, { method: 'POST', body: {} });
      reload();
    },
    setFavorite: async (id, starred) => {
      await door(`/${encodeURIComponent(id)}/favorite`, { method: 'POST', body: { starred } });
      reload();
    },
    hide: (id) => override(id, { hidden: true }),
    deleteGrant: async (folderId, grantId) => {
      await door(`/${encodeURIComponent(folderId)}/grants/${encodeURIComponent(grantId)}`, { method: 'DELETE' });
    },
  };
}

const NO_FOLDERS: ListFolder[] = [];
