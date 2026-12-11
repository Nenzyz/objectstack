// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D2, D5, D10] The list-folder service: the one reader of folders.
 *
 * It serves the UNION of a package's declared folders (read from the metadata
 * registry, never stored) and the caller's readable `sys_list_folder` rows, as
 * one tree, and composes the condition the `folder=` list door ANDs into a
 * request. Its answers are the caller's: a folder the caller cannot read is not
 * listed, and `compose` answers it exactly as it answers an id that does not
 * exist, so a private folder's existence is not disclosed.
 *
 * ## What it never does
 *
 *  - Widen a read. The folder's condition is returned for the door to AND with
 *    the request's own filter, view, RLS and sharing scope; a record the caller
 *    cannot read through the plain list is never listed by a folder (FF-AC4).
 *  - Apply a child's condition for a parent: a folder tree is a grouping, not
 *    an OR of its subtree (D2 step 4).
 *  - Resolve tokens for the folder's owner: the condition goes back to the door
 *    unresolved, and the engine resolves `{current_user_id}` for the reader.
 *
 * ## Declared folders (D5)
 *
 * A declared folder's id is `pkg:<package>:<object>:<key>`. Access is judged at
 * read time from its `access` list through the same user-scoped graph checks a
 * grant uses; absent, every member of the organization reads it. An
 * administrator's `sys_list_folder_override` row hides or relabels it; a row
 * for an id no enabled package declares is ignored.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { FolderMemberIds } from '@objectstack/spec/data';
import { declaredListFolderId, listFolderKeyOf, type ListFolder } from '@objectstack/spec/ui';
import type { FolderGrantExpander } from './list-folder-grants.js';
import { LIST_FOLDER_OBJECT, LIST_FOLDER_GRANT_OBJECT } from './list-folder-grants.js';
import { LIST_FOLDER_MEMBER_OBJECT, LIST_FOLDER_OVERRIDE_OBJECT } from './list-folder-hooks.js';
import { reconcileMembers } from './list-folder-member-cascade.js';
import { validateFolderFilter } from './list-folder-validation.js';
import type { OptionalSharingLogger } from './logger-shapes.js';

/** The service name on the kernel (`ctx.registerService`), read by the REST door through `kernelServiceProvider`. */
export const LIST_FOLDER_SERVICE_NAME = 'list-folders';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as unknown as ExecutionContext;

/**
 * A system context that stays inside `ctx`'s organization: the engine's tenant
 * wall applies to a system read or write that names a `tenantId`. A delete door
 * reads and removes under this, never under the bare `SYSTEM_CTX`.
 */
function fencedSystem(ctx: ExecutionContext, attributedUserId?: string): ExecutionContext {
  return {
    isSystem: true,
    positions: [],
    permissions: [],
    ...(attributedUserId ? { attributedUserId } : {}),
    ...(ctx?.tenantId != null && ctx.tenantId !== '' ? { tenantId: String(ctx.tenantId) } : {}),
  } as unknown as ExecutionContext;
}

/** Rows per page of the subtree walk and the child delete. */
const DEFAULT_PAGE = 1000;

export type FolderAccessLevel = 'owner' | 'edit' | 'read';

/** One folder as the tree serves it. */
export interface ListFolderNode {
  id: string;
  object_name: string;
  label: string;
  description?: string;
  /** The parent's id, or `null` at the top level (a parent the caller cannot read is shown as the top level). */
  parent: string | null;
  kind: 'dynamic' | 'static';
  declared: boolean;
  package_id?: string;
  /** The caller's access: `owner` of a user folder, `edit`, or `read`. */
  access: FolderAccessLevel;
  /** What the caller may do to it; a console offers an action only when it is listed (FF-AC6). */
  actions: Array<'rename' | 'refilter' | 'move' | 'delete' | 'share' | 'copy' | 'hide' | 'members'>;
  favorite: boolean;
  filter?: unknown;
  view_config?: unknown;
  owner_id?: string;
}

/** A refusal the door maps to a status: `NOT_FOUND` 404, `INVALID_REQUEST` 400, `NOT_IMPLEMENTED` 501. */
export class ListFolderRefusal extends Error {
  readonly code: 'NOT_FOUND' | 'INVALID_REQUEST' | 'NOT_IMPLEMENTED' | 'PERMISSION_DENIED';
  readonly status: number;
  constructor(code: ListFolderRefusal['code'], status: number, message: string) {
    super(message);
    this.name = 'ListFolderRefusal';
    this.code = code;
    this.status = status;
  }
}

interface ServiceEngine {
  find(object: string, options?: any): Promise<any>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, data: any, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
  getSchema?(name: string): { fields?: Record<string, any> } | undefined;
  registry?: { listItems?<T>(type: string, packageId?: string): T[] };
}

export interface ListFolderServiceOptions {
  engine: ServiceEngine;
  expander: FolderGrantExpander;
  logger?: OptionalSharingLogger;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const FAVORITES_KEY = (object: string) => `list.folder.favorites.${object}`;

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** An inline locale map, or a plain string, resolved for `locale`: exact, language, `en`, first. */
function resolveLabel(label: unknown, locale: string | undefined): string {
  if (typeof label === 'string') return label;
  if (isRecord(label)) {
    const lang = locale?.split('-')[0];
    for (const k of [locale, lang, 'en']) if (k && typeof label[k] === 'string') return label[k] as string;
    const first = Object.values(label).find((v) => typeof v === 'string');
    if (typeof first === 'string') return first;
  }
  return '';
}

export class ListFolderService {
  private readonly engine: ServiceEngine;
  private readonly expander: FolderGrantExpander;
  private readonly logger?: OptionalSharingLogger;
  /** Rows per page of the subtree walk and the child delete (a test lowers it). */
  pageSize = DEFAULT_PAGE;
  /** Declared folders already reported invalid (reported once per id). */
  private readonly reportedInvalid = new Set<string>();

  constructor(opts: ListFolderServiceOptions) {
    this.engine = opts.engine;
    this.expander = opts.expander;
    this.logger = opts.logger;
  }

  // ── declared folders ────────────────────────────────────────────────────

  /** Every declared folder of `object` from the enabled packages: the registry hides a disabled package's items. */
  private declaredOf(object?: string): Array<{ id: string; object: string; key: string; packageId: string; def: ListFolder }> {
    const items = this.engine.registry?.listItems?.<any>('view') ?? [];
    const out: Array<{ id: string; object: string; key: string; packageId: string; def: ListFolder }> = [];
    for (const item of items) {
      const folders = item?.listFolders;
      if (!isRecord(folders)) continue;
      const obj = String(item.object ?? item.name ?? '');
      if (!obj || (object && obj !== object)) continue;
      const packageId = String(item._packageId ?? item.packageId ?? '');
      if (!packageId) continue; // a declared folder belongs to a package: no id without one
      for (const [key, def] of Object.entries(folders)) {
        const id = declaredListFolderId(packageId, obj, key);
        if (!this.validDeclared(id, obj, def as ListFolder)) continue;
        out.push({ id, object: obj, key, packageId, def: def as ListFolder });
      }
    }
    return out;
  }

  /**
   * ADR-0159 D4, validation at load: a declared dynamic folder's filter is
   * checked against its object (unknown field, dotted related path, unresolvable
   * nested relation). A folder that fails is logged BY NAME, once, and omitted
   * from every answer, rather than served and refused at every read. Ids are
   * package-qualified, so two packages declaring the same key never collide.
   */
  private validDeclared(id: string, object: string, def: ListFolder): boolean {
    if (def?.kind === 'static' || typeof this.engine.getSchema !== 'function') return true;
    const issues = validateFolderFilter(def?.filter, object, (n) => this.engine.getSchema!(n) as never);
    if (issues.length === 0) return true;
    if (!this.reportedInvalid.has(id)) {
      this.reportedInvalid.add(id);
      this.logger?.warn?.(`[list-folder] the declared folder '${id}' is omitted: its filter is not valid for '${object}' — ${issues.map((i) => `${i.field}: ${i.message}`).join(' ')}`, { folder: id, object });
    }
    return false;
  }

  /** The declared folder an id names, for the hooks' parent check. */
  declared(id: string): { object: string } | undefined {
    const parts = listFolderKeyOf(id);
    if (!parts) return undefined;
    const hit = this.declaredOf(parts.object).find((d) => d.id === id);
    return hit ? { object: hit.object } : undefined;
  }

  /** All declared ids, for the boot sweep of overrides and members. */
  declaredIds(): Set<string> {
    return new Set(this.declaredOf().map((d) => d.id));
  }

  /**
   * The overrides of the CALLER's organization: an administrator's hide or
   * relabel is that organization's (ADR-0131), read as the system but fenced to
   * the caller's organization by hand, because the system read carries no wall.
   * A caller with no organization (a `single` posture without one) reads every row.
   */
  private async overrides(ctx: ExecutionContext): Promise<Map<string, { hidden: boolean; label_override?: string }>> {
    const org = ctx?.tenantId != null && ctx.tenantId !== '' ? String(ctx.tenantId) : undefined;
    const rows = (await this.engine.find(LIST_FOLDER_OVERRIDE_OBJECT, { where: org ? { organization_id: org } : {}, limit: 5000, context: SYSTEM_CTX })) as any[];
    const map = new Map<string, { hidden: boolean; label_override?: string }>();
    for (const r of rows ?? []) {
      map.set(String(r.folder), { hidden: r.hidden === true || r.hidden === 1, ...(r.label_override ? { label_override: String(r.label_override) } : {}) });
    }
    return map;
  }

  /** The caller's access to a declared folder, judged now: `undefined` = none. */
  private async declaredAccess(def: ListFolder, ctx: ExecutionContext): Promise<FolderAccessLevel | undefined> {
    const userId = ctx?.userId != null ? String(ctx.userId) : undefined;
    if (!userId) return undefined;
    if (!def.access || def.access.length === 0) return 'read'; // every member of the organization
    let level: FolderAccessLevel | undefined;
    for (const entry of def.access) {
      const reaches = await this.expander.folderPrincipalReachesUser(
        { principal_type: entry.principal_type, principal: entry.principal, organization_id: ctx.tenantId ?? null },
        userId,
      );
      if (!reaches) continue;
      if (entry.access === 'edit') return 'edit';
      level = 'read';
    }
    return level;
  }

  private declaredNode(
    d: { id: string; object: string; key: string; packageId: string; def: ListFolder },
    access: FolderAccessLevel,
    override: { hidden: boolean; label_override?: string } | undefined,
    ctx: ExecutionContext,
  ): ListFolderNode {
    // The label is the declared one resolved for the caller's locale (an inline locale map: en, uk, ru, …),
    // unless an administrator relabelled the folder. A translation-bundle group for folders is a later addition.
    const label = override?.label_override ?? resolveLabel(d.def.label, (ctx as any)?.locale);
    const admin = Array.isArray((ctx as any)?.systemPermissions) && (ctx as any).systemPermissions.includes('manage_list_folders');
    return {
      id: d.id,
      object_name: d.object,
      label,
      ...(d.def.description ? { description: d.def.description } : {}),
      parent: d.def.parent ? declaredListFolderId(d.packageId, d.object, d.def.parent) : null,
      kind: (d.def.kind ?? 'dynamic') as 'dynamic' | 'static',
      declared: true,
      package_id: d.packageId,
      access,
      // A declared folder is never re-filtered, moved or deleted by a user; `edit` is member edits of a static one.
      // A `manage_list_folders` holder hides it or relabels it (`label_override`, an override row; D5, FF-AC8).
      actions: [
        'copy',
        ...(access === 'edit' && d.def.kind === 'static' ? (['members'] as const) : []),
        ...(admin ? (['rename', 'hide'] as const) : []),
      ],
      favorite: false,
      ...(d.def.kind !== 'static' ? { filter: d.def.filter } : {}),
      ...(d.def.view_config ? { view_config: d.def.view_config } : {}),
    };
  }

  // ── stored folders ──────────────────────────────────────────────────────

  private storedNode(row: any, access: FolderAccessLevel): ListFolderNode {
    const isOwner = access === 'owner';
    const kind = row.kind === 'static' ? 'static' : 'dynamic';
    return {
      id: String(row.id),
      object_name: String(row.object_name),
      label: String(row.label ?? ''),
      ...(row.description ? { description: String(row.description) } : {}),
      parent: row.parent != null && row.parent !== '' ? String(row.parent) : null,
      kind,
      declared: false,
      access,
      actions: [
        'copy',
        ...(access === 'owner' || access === 'edit' ? (['rename', 'move'] as const) : []),
        ...((access === 'owner' || access === 'edit') && kind === 'dynamic' ? (['refilter'] as const) : []),
        ...((access === 'owner' || access === 'edit') && kind === 'static' ? (['members'] as const) : []),
        ...(isOwner ? (['delete', 'share'] as const) : []),
      ],
      favorite: false,
      ...(kind === 'dynamic' ? { filter: parseJson(row.filter) } : {}),
      ...(row.view_config ? { view_config: parseJson(row.view_config) } : {}),
      ...(row.owner_id != null ? { owner_id: String(row.owner_id) } : {}),
    };
  }

  /** The caller's access to each of `rows`, from ownership and the `list_folder` shares that name them. */
  private async accessOf(rows: any[], ctx: ExecutionContext): Promise<Map<string, FolderAccessLevel>> {
    const userId = ctx?.userId != null ? String(ctx.userId) : '';
    const out = new Map<string, FolderAccessLevel>();
    const foreign = rows.filter((r) => String(r.owner_id) !== userId).map((r) => String(r.id));
    for (const r of rows) if (String(r.owner_id) === userId) out.set(String(r.id), 'owner');
    if (foreign.length) {
      const shares = (await this.engine.find('sys_record_share', {
        where: { object_name: LIST_FOLDER_OBJECT, record_id: { $in: foreign }, recipient_id: userId },
        limit: 5000,
        context: SYSTEM_CTX,
      })) as any[];
      for (const s of shares ?? []) {
        const id = String(s.record_id);
        if (s.access_level === 'edit') out.set(id, 'edit');
        else if (!out.has(id)) out.set(id, 'read');
      }
      // Readable through the engine but with no share row (a platform administrator's wildcard): read.
      for (const id of foreign) if (!out.has(id)) out.set(id, 'read');
    }
    return out;
  }

  // ── favourites (D10) ────────────────────────────────────────────────────

  private async readFavorites(object: string, userId: string, organizationId?: string | null): Promise<{ ids: Set<string>; unstarred: Set<string>; rowId?: string }> {
    // One row per user, key and organization: a user of two organizations keeps two lists.
    const where: Record<string, unknown> = { user_id: userId, key: FAVORITES_KEY(object), ...(organizationId ? { organization_id: organizationId } : {}) };
    const rows = (await this.engine.find('sys_user_preference', { where, limit: 1, context: SYSTEM_CTX })) as any[];
    const row = rows?.[0];
    const value = parseJson(row?.value);
    const ids = new Set<string>(isRecord(value) && Array.isArray(value.ids) ? value.ids.map(String) : Array.isArray(value) ? value.map(String) : []);
    const unstarred = new Set<string>(isRecord(value) && Array.isArray(value.unstarred) ? value.unstarred.map(String) : []);
    return { ids, unstarred, ...(row?.id ? { rowId: String(row.id) } : {}) };
  }

  private async writeFavorites(object: string, userId: string, ids: Set<string>, unstarred: Set<string>, rowId: string | undefined, organizationId?: string | null): Promise<void> {
    const value = JSON.stringify({ ids: [...ids], unstarred: [...unstarred] });
    if (rowId) await this.engine.update('sys_user_preference', { value }, { where: { id: rowId }, context: SYSTEM_CTX });
    else await this.engine.insert('sys_user_preference', { user_id: userId, key: FAVORITES_KEY(object), value, ...(organizationId ? { organization_id: organizationId } : {}) }, { context: SYSTEM_CTX });
  }

  // ── reads ───────────────────────────────────────────────────────────────

  /** The caller's folder tree of `object`: declared and stored, readable only, as a flat list the console nests by `parent`. */
  async list(object: string, ctx: ExecutionContext): Promise<ListFolderNode[]> {
    const userId = ctx?.userId != null ? String(ctx.userId) : undefined;
    const nodes: ListFolderNode[] = [];

    const overrides = await this.overrides(ctx);
    for (const d of this.declaredOf(object)) {
      const override = overrides.get(d.id);
      if (override?.hidden) continue;
      const access = await this.declaredAccess(d.def, ctx);
      if (!access) continue;
      nodes.push(this.declaredNode(d, access, override, ctx));
    }

    // The caller's own read, through the engine: the owner scope and the sharing scope apply.
    const rows = (await this.engine.find(LIST_FOLDER_OBJECT, { where: { object_name: object }, limit: 5000, context: ctx })) as any[];
    const access = await this.accessOf(rows ?? [], ctx);
    for (const row of rows ?? []) nodes.push(this.storedNode(row, access.get(String(row.id)) ?? 'read'));

    // Parent visibility: a child whose parent the caller cannot read is shown at the top level, never under a stub.
    const visible = new Set(nodes.map((n) => n.id));
    for (const n of nodes) if (n.parent && !visible.has(n.parent)) n.parent = null;

    if (userId) {
      const fav = await this.readFavorites(object, userId, ctx.tenantId ?? null);
      for (const n of nodes) {
        const declaredDefault = n.declared ? this.declaredOf(object).find((d) => d.id === n.id)?.def.favorite === true : false;
        n.favorite = fav.ids.has(n.id) || (declaredDefault && !fav.unstarred.has(n.id));
      }
    }
    return nodes.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  }

  /** One folder the caller may read, or `undefined`: never says whether an unreadable one exists. */
  async get(id: string, ctx: ExecutionContext): Promise<ListFolderNode | undefined> {
    const parts = listFolderKeyOf(id);
    if (parts) {
      const d = this.declaredOf(parts.object).find((x) => x.id === id);
      if (!d) return undefined;
      const override = (await this.overrides(ctx)).get(id);
      if (override?.hidden) return undefined;
      const access = await this.declaredAccess(d.def, ctx);
      return access ? this.declaredNode(d, access, override, ctx) : undefined;
    }
    const rows = (await this.engine.find(LIST_FOLDER_OBJECT, { where: { id }, limit: 1, context: ctx })) as any[];
    const row = rows?.[0];
    if (!row) return undefined;
    const access = await this.accessOf([row], ctx);
    return this.storedNode(row, access.get(String(row.id)) ?? 'read');
  }

  /**
   * The condition the list door ANDs into a request for `object` under folder
   * `id` (D2). 404 for a folder the caller cannot read (the answer of an id
   * that does not exist), 400 for a folder of another object. A static folder
   * composes to the engine-internal `FolderMemberIds` leaf as the `$in`
   * comparand of `id` (D6): one subquery over `sys_list_folder_member`, carrying
   * the reader's organization fence, never an id list read into memory. The
   * reader is the caller; the engine's seam refuses a leaf whose reader is
   * anyone else.
   */
  async compose(object: string, id: string, ctx: ExecutionContext): Promise<{ condition: unknown; folder: ListFolderNode }> {
    const folder = await this.get(id, ctx);
    if (!folder) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    if (folder.object_name !== object) {
      throw new ListFolderRefusal('INVALID_REQUEST', 400, `The folder '${id}' lists '${folder.object_name}', not '${object}'. A folder narrows the list of its own object.`);
    }
    if (folder.kind === 'static') {
      const reader = ctx?.userId != null && ctx.userId !== '' ? String(ctx.userId) : ctx?.isSystem === true ? 'system' : '';
      if (reader === '') throw new ListFolderRefusal('INVALID_REQUEST', 400, `The folder '${id}' is a static folder, listed for a signed-in user.`);
      return { condition: { id: { $in: FolderMemberIds.of({ object, folder: id, reader }) } }, folder };
    }
    // Only the selected folder's own condition, never its children's (D2 step 4).
    return { condition: folder.filter, folder };
  }

  // ── writes ──────────────────────────────────────────────────────────────

  /** Star or unstar a folder the caller can read; the list follows the user to every browser (D10). */
  async setFavorite(object: string, id: string, starred: boolean, ctx: ExecutionContext): Promise<void> {
    const userId = ctx?.userId != null ? String(ctx.userId) : undefined;
    if (!userId) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    const folder = await this.get(id, ctx);
    if (!folder || folder.object_name !== object) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    const fav = await this.readFavorites(object, userId, ctx.tenantId ?? null);
    // A star on a folder that later became unreadable is ignored on read; prune those now.
    const readable = new Set((await this.list(object, ctx)).map((n) => n.id));
    for (const x of [...fav.ids]) if (!readable.has(x)) fav.ids.delete(x);
    for (const x of [...fav.unstarred]) if (!readable.has(x)) fav.unstarred.delete(x);
    if (starred) {
      fav.ids.add(id);
      fav.unstarred.delete(id);
    } else {
      fav.ids.delete(id);
      // An explicit unstar is remembered, or a declared folder's default star would come back.
      fav.unstarred.add(id);
    }
    await this.writeFavorites(object, userId, fav.ids, fav.unstarred, fav.rowId, ctx.tenantId ?? null);
  }

  /** Copy a folder the caller can read into a PRIVATE folder the caller owns, with no grants (D5). */
  async copy(id: string, label: string | undefined, ctx: ExecutionContext): Promise<{ id: string }> {
    const folder = await this.get(id, ctx);
    if (!folder) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    const created = (await this.engine.insert(
      'sys_list_folder',
      {
        object_name: folder.object_name,
        label: label ?? `${folder.label} (copy)`,
        kind: folder.kind,
        ...(folder.kind === 'dynamic' ? { filter: folder.filter } : {}),
        ...(folder.view_config ? { view_config: folder.view_config } : {}),
        // The copy sits at the top level: the copier owns it, nobody else sees it, and its parent is not carried.
        ...(ctx.tenantId ? { organization_id: ctx.tenantId } : {}),
      },
      { context: ctx },
    )) as any;
    return { id: String(created?.id) };
  }


  // ── static folder members (FF1c0) ───────────────────────────────────────

  /**
   * The folder a members door acts on, judged as the caller: a folder the caller
   * cannot read is 404 (the answer of an id that does not exist), a dynamic
   * folder holds no members (400), and a caller who may read but not edit it is
   * refused (403): membership edits need `edit` on the folder (FF-AC9).
   */
  private async memberFolder(id: string, ctx: ExecutionContext, edit: boolean): Promise<ListFolderNode> {
    const folder = await this.get(id, ctx);
    if (!folder) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    if (folder.kind !== 'static') {
      throw new ListFolderRefusal('INVALID_REQUEST', 400, `The folder '${id}' is a dynamic folder: it lists the records its filter matches. Hand-picked members belong to a static folder.`);
    }
    if (edit && !folder.actions.includes('members')) {
      throw new ListFolderRefusal('PERMISSION_DENIED', 403, 'Adding or removing the records of a folder takes edit access to it: only its owner, or someone it is shared with at edit level, changes its members.');
    }
    return folder;
  }

  /** The distinct, non-empty record ids a members request names. */
  private recordIdsOf(ids: unknown): string[] {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((x) => typeof x !== 'string' || x === '')) {
      throw new ListFolderRefusal('INVALID_REQUEST', 400, 'Name the records as a non-empty list of record ids: { "record_ids": ["..."] }.');
    }
    return [...new Set(ids as string[])];
  }

  /**
   * Add records to a static folder (FF-AC9). Idempotent: a record already in the
   * folder stays one row (the unique `(folder, object_name, record_id)`), and a
   * race that loses to the index counts as already there. Each record must be
   * one the caller can read, so the door confirms nothing about a record it
   * could not list. The rows are written as the folder's organization (the
   * member baseline carries no write the edit grantee holds), credited to the
   * caller.
   */
  async addMembers(id: string, recordIds: unknown, ctx: ExecutionContext): Promise<{ added: number; already: number }> {
    const folder = await this.memberFolder(id, ctx, true);
    const ids = this.recordIdsOf(recordIds);
    const missing: string[] = [];
    for (let i = 0; i < ids.length; i += this.pageSize) {
      const chunk = ids.slice(i, i + this.pageSize);
      const found = (await this.engine.find(folder.object_name, { where: { id: { $in: chunk } }, fields: ['id'], limit: chunk.length, context: ctx })) as any[];
      const seen = new Set((found ?? []).map((r) => String(r.id)));
      for (const rid of chunk) if (!seen.has(rid)) missing.push(rid);
    }
    if (missing.length > 0) {
      throw new ListFolderRefusal('INVALID_REQUEST', 400, `No such record in '${folder.object_name}' for you to add: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}.`);
    }
    const userId = ctx?.userId != null ? String(ctx.userId) : undefined;
    const system = fencedSystem(ctx, userId);
    const have = new Set<string>();
    for (let i = 0; i < ids.length; i += this.pageSize) {
      const chunk = ids.slice(i, i + this.pageSize);
      const rows = (await this.engine.find(LIST_FOLDER_MEMBER_OBJECT, { where: { folder: id, object_name: folder.object_name, record_id: { $in: chunk } }, limit: chunk.length, context: system })) as any[];
      for (const r of rows ?? []) have.add(String(r.record_id));
    }
    let added = 0;
    for (const rid of ids) {
      if (have.has(rid)) continue;
      try {
        await this.engine.insert('sys_list_folder_member', { folder: id, object_name: folder.object_name, record_id: rid, ...(ctx.tenantId ? { organization_id: String(ctx.tenantId) } : {}) }, { context: system });
        added += 1;
      } catch (err: any) {
        // A concurrent add of the same record wins the unique index: that is "already there", not a failure.
        // Only a unique-violation signal counts (never NOT NULL / check / foreign-key faults), and the row must
        // be there on a re-read before it is counted as `already`.
        if (!isUniqueViolation(err) || !(await this.memberExists(id, folder.object_name, rid, system))) throw err;
      }
    }
    return { added, already: ids.length - added };
  }

  /** Is `recordId` a member row of `folder` (read as `system`)? The re-read behind a unique-violation catch. */
  private async memberExists(folder: string, object: string, recordId: string, system: ExecutionContext): Promise<boolean> {
    const rows = (await this.engine.find(LIST_FOLDER_MEMBER_OBJECT, { where: { folder, object_name: object, record_id: recordId }, limit: 1, context: system })) as any[];
    return (rows?.length ?? 0) > 0;
  }

  /** Remove records from a static folder: edit access, and removing a record that is not a member is a no-op. */
  async removeMembers(id: string, recordIds: unknown, ctx: ExecutionContext): Promise<{ removed: number }> {
    const folder = await this.memberFolder(id, ctx, true);
    const ids = this.recordIdsOf(recordIds);
    const system = fencedSystem(ctx, ctx?.userId != null ? String(ctx.userId) : undefined);
    let removed = 0;
    for (let i = 0; i < ids.length; i += this.pageSize) {
      const chunk = ids.slice(i, i + this.pageSize);
      const where = { folder: id, object_name: folder.object_name, record_id: { $in: chunk } };
      const rows = (await this.engine.find(LIST_FOLDER_MEMBER_OBJECT, { where, limit: chunk.length, context: system })) as any[];
      if (!rows?.length) continue;
      await this.engine.delete(LIST_FOLDER_MEMBER_OBJECT, { where, multi: true, context: system });
      removed += rows.length;
    }
    return { removed };
  }

  /**
   * One page of a static folder's member record ids, in id order, for a reader
   * of the folder. The page is intersected with the records the CALLER can read
   * (their own context, so their own read scope): a member row grants nothing,
   * and the listing never confirms the id of a record outside that scope
   * ("narrows, never widens"). A page can therefore hold fewer ids than `limit`.
   */
  async listMembers(id: string, page: { limit?: number; offset?: number }, ctx: ExecutionContext): Promise<{ record_ids: string[]; limit: number; offset: number }> {
    const folder = await this.memberFolder(id, ctx, false);
    const limit = Math.min(Math.max(Math.trunc(page.limit ?? this.pageSize), 1), this.pageSize);
    const offset = Math.max(Math.trunc(page.offset ?? 0), 0);
    const rows = (await this.engine.find(LIST_FOLDER_MEMBER_OBJECT, {
      where: { folder: id, object_name: folder.object_name }, limit, offset, orderBy: [{ field: 'record_id', order: 'asc' }], context: fencedSystem(ctx),
    })) as any[];
    const ids = (rows ?? []).map((r) => String(r.record_id));
    if (ids.length === 0) return { record_ids: [], limit, offset };
    const readable = (await this.engine.find(folder.object_name, { where: { id: { $in: ids } }, fields: ['id'], limit: ids.length, context: ctx })) as any[];
    const ok = new Set((readable ?? []).map((r) => String(r.id)));
    return { record_ids: ids.filter((rid) => ok.has(rid)), limit, offset };
  }

  /**
   * Boot: drop member rows of a folder that no longer exists — a declared folder
   * its package stopped shipping, or a stored folder deleted past its hook (the
   * member's `folder` is text, so no foreign key does it; D1, D5).
   */
  async sweepOrphanMembers(): Promise<number> {
    const known = this.declaredIds();
    const folders = new Set<string>();
    const rows = (await this.findAll(LIST_FOLDER_OBJECT, {}, SYSTEM_CTX)) as any[];
    for (const r of rows) folders.add(String(r.id));
    const members = (await this.findAll(LIST_FOLDER_MEMBER_OBJECT, {}, SYSTEM_CTX)) as any[];
    let swept = 0;
    for (const m of members) {
      const f = String(m.folder);
      if (listFolderKeyOf(f) ? known.has(f) : folders.has(f)) continue;
      await this.engine.delete(LIST_FOLDER_MEMBER_OBJECT, { where: { id: String(m.id) }, context: SYSTEM_CTX });
      swept += 1;
    }
    // A record the engine no longer holds (live or in the bin) leaves its folders too: the retention reaper and a crash leave such rows.
    const objects = [...new Set(members.map((m) => String(m.object_name)))];
    for (const object of objects) swept += await reconcileMembers(this.engine as never, object).catch(() => 0);
    if (swept) this.logger?.info?.('[list-folder] swept member rows naming no existing folder or record', { swept });
    return swept;
  }

  // ── deletes: the owner's doors (ADR-0159 D1, D7) ────────────────────────

  private isAdmin(ctx: ExecutionContext): boolean {
    const caps = (ctx as any)?.systemPermissions;
    return Array.isArray(caps) && caps.includes('manage_list_folders');
  }

  /** The folder row `id` names, for a delete: the owner's own, or any row of the caller's organization to an administrator. */
  private async folderRowForDelete(id: string, ctx: ExecutionContext): Promise<any> {
    if (listFolderKeyOf(id)) {
      throw new ListFolderRefusal('PERMISSION_DENIED', 403, 'A folder a package declares is not deleted: it is shipped by its package. An administrator hides it, and anyone copies it.');
    }
    // An administrator reads past the sharing scope but never past the organization wall.
    const readAs = this.isAdmin(ctx) ? fencedSystem(ctx) : ctx;
    const row = ((await this.engine.find(LIST_FOLDER_OBJECT, { where: { id }, limit: 1, context: readAs })) as any[])?.[0];
    if (!row) throw new ListFolderRefusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
    const userId = ctx?.userId != null ? String(ctx.userId) : '';
    if (!this.isAdmin(ctx) && String(row.owner_id) !== userId) {
      // A share widens read and edit, never delete (ADR-0111 D3, ADR-0159 D9 Cut 2).
      throw new ListFolderRefusal('PERMISSION_DENIED', 403, 'Only a folder\'s owner deletes it. A folder shared with you can be used (and, with edit access, changed), never deleted.');
    }
    return row;
  }

  /** Every row of `where` under `ctx`, a page at a time. */
  private async findAll(object: string, where: Record<string, unknown>, ctx: ExecutionContext): Promise<any[]> {
    const out: any[] = [];
    for (let offset = 0; ; offset += this.pageSize) {
      const page = (await this.engine.find(object, { where, limit: this.pageSize, offset, orderBy: [{ field: 'id', order: 'asc' }], context: ctx })) as any[];
      const rows = Array.isArray(page) ? page : [];
      out.push(...rows);
      if (rows.length < this.pageSize) return out;
    }
  }

  /**
   * Delete a folder, with its subtree, grants and shares. The owner's door: a
   * member's baseline carries no delete bit (the `everyone` anchor never does,
   * ADR-0090 D5), so the authorization is structural — the folder's owner, or a
   * `manage_list_folders` holder. A subtree holding a folder the caller does not
   * own is refused and names it (FF-AC5).
   *
   * The delete is the platform's own-row door shape (`removeOwnRow` in core):
   * a system write attributed to the person who asked and held inside their
   * organization. It is not `removeOwnRow` itself because the subtree check
   * sits between the ownership check and the write, and the refusals are this
   * door's `ListFolderRefusal`s.
   */
  async deleteFolder(id: string, ctx: ExecutionContext): Promise<void> {
    const row = await this.folderRowForDelete(id, ctx);
    const userId = ctx?.userId != null ? String(ctx.userId) : '';
    if (!this.isAdmin(ctx)) {
      let frontier = [String(row.id)];
      const seen = new Set(frontier);
      while (frontier.length) {
        const kids = await this.findAll(LIST_FOLDER_OBJECT, { parent: { $in: frontier } }, fencedSystem(ctx));
        frontier = [];
        for (const k of kids) {
          if (seen.has(String(k.id))) continue;
          seen.add(String(k.id));
          if (String(k.owner_id) !== userId) {
            throw new ListFolderRefusal('PERMISSION_DENIED', 403, `The folder was not deleted: it holds the folder '${k.label ?? k.id}', which belongs to someone else, and a folder is deleted with its subtree only if you may delete every folder in it. Move that folder out, or ask its owner.`);
          }
          frontier.push(String(k.id));
        }
      }
    }
    await this.engine.delete(LIST_FOLDER_OBJECT, { where: { id: String(row.id) }, context: fencedSystem(ctx, userId || undefined) });
  }

  /** Withdraw one grant of a folder: the owner's door (or an administrator's); its shares go with it. */
  async deleteGrant(folderId: string, grantId: string, ctx: ExecutionContext): Promise<void> {
    await this.folderRowForDelete(folderId, ctx);
    const userId = ctx?.userId != null ? String(ctx.userId) : '';
    const rows = (await this.engine.find(LIST_FOLDER_GRANT_OBJECT, { where: { id: grantId, folder: folderId }, limit: 1, context: fencedSystem(ctx) })) as any[];
    if (!rows?.[0]) throw new ListFolderRefusal('NOT_FOUND', 404, `The grant '${grantId}' was not found on the folder '${folderId}'.`);
    await this.engine.delete(LIST_FOLDER_GRANT_OBJECT, { where: { id: grantId }, context: fencedSystem(ctx, userId || undefined) });
  }

  /** Boot: drop override rows naming a folder no enabled package declares (D5). */
  async sweepOrphanOverrides(): Promise<number> {
    const known = this.declaredIds();
    const rows = (await this.engine.find(LIST_FOLDER_OVERRIDE_OBJECT, { where: {}, limit: 5000, context: SYSTEM_CTX })) as any[];
    let swept = 0;
    for (const r of rows ?? []) {
      if (!known.has(String(r.folder))) {
        await this.engine.delete(LIST_FOLDER_OVERRIDE_OBJECT, { where: { id: String(r.id) }, context: SYSTEM_CTX });
        swept += 1;
      }
    }
    if (swept) this.logger?.info?.('[list-folder] swept override rows naming no declared folder', { swept });
    return swept;
  }
}

/**
 * Is `err` a UNIQUE-index violation (and nothing else)? SQLite `UNIQUE constraint
 * failed`, Postgres `duplicate key` / SQLSTATE `23505`, MySQL `Duplicate entry`
 * / `ER_DUP_ENTRY`. A `NOT NULL`, check or foreign-key fault is not one.
 */
export function isUniqueViolation(err: unknown): boolean {
  for (let e = err as any, depth = 0; e && typeof e === 'object' && depth < 4; e = e.cause, depth++) {
    if (e.name === 'DuplicateRecordError' || String(e.code ?? '') === '23505' || /^(SQLITE_CONSTRAINT_UNIQUE|ER_DUP_ENTRY)$/.test(String(e.code ?? ''))) return true;
    if (/UNIQUE constraint failed|unique constraint|duplicate key|Duplicate entry|ER_DUP_ENTRY|SQLITE_CONSTRAINT_UNIQUE/i.test(String(e.message ?? ''))) return true;
  }
  return false;
}
