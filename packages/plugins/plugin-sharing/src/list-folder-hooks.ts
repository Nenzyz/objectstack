// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D1, D3, D5, D7] The write rules of the three list-folder objects.
 *
 * Two layers, by what each can see:
 *
 *  - **Hooks** judge the row: the owner is stamped and fixed, `kind` agrees
 *    with `filter`, a filter names fields the object has, a parent exists, is
 *    of the same object and closes no cycle, a grant's `owner_id` is stamped
 *    from its folder, a deleted folder takes its grants, shares and subtree
 *    with it.
 *  - **The guard middleware** judges the caller, which hooks cannot see (a hook
 *    session carries no capabilities): who may write a folder's grants (its
 *    owner, or a holder of `manage_list_folders`), and who may write an
 *    override (a holder of `manage_list_folders`).
 *
 * The folder's own read and write scope is the sharing middleware's: `private`
 * sharing model, widened by the `list_folder` shares the materialiser writes
 * (`list-folder-grants.ts`); a share widens edit, never delete (ADR-0111 D3).
 */

import { validationFailure } from '@objectstack/types';
import { readAffectedRows, stashAffectedRows } from './bulk-recompute.js';
import { hasMembers, reconcileMembers } from './list-folder-member-cascade.js';
import { resolveEngineDeleteDispatch, resolveEngineUpdateDispatch } from '@objectstack/objectql';
import { listFolderKeyOf } from '@objectstack/spec/ui';
import { validateFolderFilter, type FolderSchemaLookup } from './list-folder-validation.js';
import { LIST_FOLDER_GRANT_OBJECT, LIST_FOLDER_OBJECT, type ListFolderGrantService } from './list-folder-grants.js';
import type { OptionalSharingLogger } from './logger-shapes.js';

export const LIST_FOLDER_OVERRIDE_OBJECT = 'sys_list_folder_override';
export const LIST_FOLDER_MEMBER_OBJECT = 'sys_list_folder_member';
export const LIST_FOLDER_HOOK_PACKAGE = 'plugin-sharing:list-folders';
export const LIST_FOLDER_ADMIN_CAPABILITY = 'manage_list_folders';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** What the hooks need from a package's declared folders (the folder service answers it). */
export interface DeclaredFolderLookup {
  /** The declared folder an id names, or `undefined` when no enabled package declares it. */
  declared(id: string): { object: string } | undefined;
}

interface HookEngine {
  registerHook(event: string, handler: (ctx: any) => any, options?: { object?: string | string[]; priority?: number; packageId?: string }): void;
  unregisterHooksByPackage?(packageId: string): number;
  find(object: string, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
  registerMiddleware?(mw: (ctx: any, next: () => Promise<void>) => Promise<void>, options?: { object?: string }): void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o: unknown, k: string): boolean => isRecord(o) && Object.prototype.hasOwnProperty.call(o, k);
const same = (a: unknown, b: unknown): boolean => (a == null || a === '' ? null : String(a)) === (b == null || b === '' ? null : String(b));

function refuse(message: string, field: string, code = 'invalid_value'): Error {
  return validationFailure(message, [{ field, code, message }]);
}

function forbidden(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  return err;
}

/** A JSON column can arrive as text (a driver round trip, a form post). */
function asJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const isSystemSession = (ctx: any): boolean => ctx?.session?.isSystem === true;

export interface ListFolderHookOptions {
  getSchema: FolderSchemaLookup;
  grants: ListFolderGrantService;
  declared?: DeclaredFolderLookup;
  logger?: OptionalSharingLogger;
}

/** The folder row `id` names, read as the system; `null` when absent. */
async function readFolder(engine: HookEngine, id: unknown): Promise<any | null> {
  if (id == null || id === '') return null;
  const rows = await engine.find(LIST_FOLDER_OBJECT, { where: { id: String(id) }, limit: 1, context: SYSTEM_CTX });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

/** A system context held inside one organization (the folder's), for the cascade writes and the subtree reads. */
function systemOf(organizationId: unknown): any {
  return organizationId != null && organizationId !== '' ? { ...SYSTEM_CTX, tenantId: String(organizationId) } : SYSTEM_CTX;
}

/**
 * Can `session` nest a folder under the stored folder `row`? The session read
 * it (so the organization wall, the owner scope and the sharing scope applied);
 * nesting needs more than reading: the owner, or an `edit` share. A read-only
 * grantee nests nothing under a folder they cannot change.
 */
async function mayNestUnder(engine: HookEngine, row: any, session: any): Promise<boolean> {
  const userId = session?.userId != null ? String(session.userId) : undefined;
  if (userId === undefined) return false;
  if (String(row.owner_id) === userId) return true;
  const shares = await engine.find('sys_record_share', {
    where: { object_name: LIST_FOLDER_OBJECT, record_id: String(row.id), recipient_id: userId, access_level: 'edit' },
    limit: 1,
    context: systemOf(row.organization_id),
  });
  return Array.isArray(shares) && shares.length > 0;
}

/**
 * Judge a parent id against the folder's object; refuse a missing, foreign-object or cyclic one.
 * A stored parent is judged AS THE CALLER (`session`): one the caller cannot read, in another
 * organization, or cannot change is refused exactly as one that does not exist, so a probe
 * across organizations or users learns nothing from the answer.
 */
async function assertParent(engine: HookEngine, opts: ListFolderHookOptions, parentId: unknown, objectName: string, session: any, selfId?: string): Promise<void> {
  if (parentId == null || parentId === '') return;
  const parent = String(parentId);
  if (selfId && parent === selfId) throw refuse('A folder cannot be its own parent.', 'parent', 'cycle');
  if (listFolderKeyOf(parent)) {
    const declared = opts.declared?.declared(parent);
    if (!declared) throw refuse(`The parent '${parent}' is not a folder any enabled package declares.`, 'parent', 'not_found');
    if (declared.object !== objectName) throw refuse(`The parent '${parent}' belongs to '${declared.object}', not '${objectName}'. A folder nests under a folder of its own object.`, 'parent', 'object_mismatch');
    return;
  }
  const system = session?.isSystem === true;
  const callerRows = system ? null : await engine.find(LIST_FOLDER_OBJECT, { where: { id: parent }, limit: 1, context: session });
  const row = system ? await readFolder(engine, parent) : Array.isArray(callerRows) && callerRows[0] ? callerRows[0] : null;
  if (!row || (!system && !(await mayNestUnder(engine, row, session)))) throw refuse(`The parent folder '${parent}' does not exist.`, 'parent', 'not_found');
  if (String(row.object_name) !== objectName) throw refuse(`The parent folder '${parent}' belongs to '${row.object_name}', not '${objectName}'. A folder nests under a folder of its own object.`, 'parent', 'object_mismatch');
  if (selfId) {
    // Walk up from the parent: meeting `selfId` is a loop.
    const seen = new Set<string>([selfId]);
    let cursor: string | null = parent;
    while (cursor && !listFolderKeyOf(cursor)) {
      if (seen.has(cursor)) throw refuse('That parent would make the folder its own ancestor. Folders nest as a tree.', 'parent', 'cycle');
      seen.add(cursor);
      const next: any = await readFolder(engine, cursor);
      cursor = next?.parent != null && next.parent !== '' ? String(next.parent) : null;
    }
  }
}

function assertKindAndFilter(kind: unknown, filter: unknown, objectName: string, opts: ListFolderHookOptions): void {
  const k = kind == null || kind === '' ? 'dynamic' : String(kind);
  if (k !== 'dynamic' && k !== 'static') throw refuse(`The folder kind '${k}' is not one of dynamic, static.`, 'kind');
  const f = asJson(filter);
  if (k === 'static') {
    if (f != null && !(isRecord(f) && Object.keys(f).length === 0)) throw refuse('A static folder lists hand-picked records and carries no filter.', 'filter');
    return;
  }
  if (f == null || !isRecord(f) || Object.keys(f).length === 0) throw refuse('A dynamic folder needs a filter. For hand-picked records create a static folder.', 'filter', 'required');
  const issues = validateFolderFilter(f, objectName, opts.getSchema);
  if (issues.length) {
    throw validationFailure(
      `The folder's filter is not valid for '${objectName}': ${issues.map((i) => i.message).join(' ')}`,
      issues.map((i) => ({ field: `filter.${i.field}`, code: 'invalid_value', message: i.message })),
    );
  }
}

/** Rows per page of the hooks' walks. */
const PAGE = 1000;

/** Every row of `where` under `context`, a page at a time (no cap: a folder with thousands of children is walked whole). */
async function findPaged(engine: HookEngine, object: string, where: Record<string, unknown>, context: unknown): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = (await engine.find(object, { where, limit: PAGE, offset, orderBy: [{ field: 'id', order: 'asc' }], context })) as any[];
    const rows = Array.isArray(page) ? page : [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** Every descendant folder row of `rootId`, breadth first (user rows only; a declared parent is no row). */
async function descendantsOf(engine: HookEngine, rootId: string, organizationId?: unknown): Promise<any[]> {
  const out: any[] = [];
  let frontier = [rootId];
  const seen = new Set<string>([rootId]);
  while (frontier.length) {
    const rows = await findPaged(engine, LIST_FOLDER_OBJECT, { parent: { $in: frontier } }, systemOf(organizationId));
    frontier = [];
    for (const r of rows ?? []) {
      const id = String(r.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(r);
      frontier.push(id);
    }
  }
  return out;
}

/** Bind the row rules. Safe to call again: the package's hooks are replaced. */
export function bindListFolderHooks(engine: HookEngine, opts: ListFolderHookOptions): void {
  if (typeof engine.registerHook !== 'function') return;
  engine.unregisterHooksByPackage?.(LIST_FOLDER_HOOK_PACKAGE);
  const reg = (event: string, object: string, handler: (ctx: any) => Promise<void>) =>
    engine.registerHook(event, handler, { object, packageId: LIST_FOLDER_HOOK_PACKAGE });

  // ── sys_list_folder ────────────────────────────────────────────────────
  reg('beforeInsert', LIST_FOLDER_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (!isRecord(data)) return;
    const caller = ctx.session?.userId != null ? String(ctx.session.userId) : undefined;
    if (!isSystemSession(ctx)) {
      if (data.owner_id != null && data.owner_id !== '' && caller !== undefined && !same(data.owner_id, caller)) {
        throw forbidden('A folder is saved in its creator\'s name: owner_id must be the signed-in user. Nobody creates a folder for another user.');
      }
      if (caller === undefined) throw forbidden('A folder needs a signed-in owner.');
      data.owner_id = caller;
    } else if ((data.owner_id == null || data.owner_id === '') && caller !== undefined) {
      data.owner_id = caller;
    }
    if (typeof data.object_name !== 'string' || data.object_name === '') throw refuse('A folder names the object it lists (object_name).', 'object_name', 'required');
    if (data.kind == null || data.kind === '') data.kind = 'dynamic';
    assertKindAndFilter(data.kind, data.filter, data.object_name, opts);
    if (data.filter !== undefined && typeof data.filter !== 'string' && data.filter !== null) data.filter = JSON.stringify(data.filter);
    await assertParent(engine, opts, data.parent, data.object_name, ctx.session);
  });

  reg('beforeUpdate', LIST_FOLDER_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    const previous = ctx.previous;
    if (!isRecord(data) || !isRecord(previous)) return;
    if (!isSystemSession(ctx) && has(data, 'owner_id') && !same(data.owner_id, previous.owner_id)) {
      throw forbidden('A folder\'s owner is fixed when the folder is saved; nobody hands a folder to another user.');
    }
    if (has(data, 'object_name') && !same(data.object_name, previous.object_name)) throw refuse('A folder lists one object for its whole life; create a new folder for another object.', 'object_name', 'immutable');
    if (has(data, 'kind') && !same(data.kind, previous.kind)) throw refuse('A folder\'s kind is fixed: a dynamic folder cannot become static, or the reverse. Create a new folder.', 'kind', 'immutable');
    const objectName = String(previous.object_name);
    if (has(data, 'filter') || has(data, 'kind')) {
      assertKindAndFilter(data.kind ?? previous.kind, has(data, 'filter') ? data.filter : previous.filter, objectName, opts);
      if (has(data, 'filter') && data.filter !== null && typeof data.filter !== 'string') data.filter = JSON.stringify(data.filter);
    }
    if (has(data, 'parent') && !same(data.parent, previous.parent)) await assertParent(engine, opts, data.parent, objectName, ctx.session, String(previous.id));
  });

  reg('beforeDelete', LIST_FOLDER_OBJECT, async (ctx) => {
    // FF-AC5: a folder with children deletes its subtree only if the caller may delete every node.
    const id = ctx.previous?.id ?? ctx.input?.id;
    if (id == null) return;
    const subtree = await descendantsOf(engine, String(id), ctx.previous?.organization_id);
    if (subtree.length === 0 || isSystemSession(ctx)) return;
    const caller = ctx.session?.userId != null ? String(ctx.session.userId) : undefined;
    const blocked = subtree.find((n) => !same(n.owner_id, caller));
    if (blocked) {
      throw forbidden(
        `The folder was not deleted: it holds the folder '${blocked.label ?? blocked.id}', which belongs to someone else, and a folder is deleted with its subtree only if you may delete every folder in it. Move that folder out, or ask its owner.`,
      );
    }
  });

  reg('afterDelete', LIST_FOLDER_OBJECT, async (ctx) => {
    const id = ctx.previous?.id ?? ctx.input?.id;
    if (id == null) return;
    await removeFolderDependents(engine, opts, String(id), ctx.previous);
  });

  // ── sys_list_folder_grant ──────────────────────────────────────────────
  reg('beforeInsert', LIST_FOLDER_GRANT_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (!isRecord(data)) return;
    if (listFolderKeyOf(String(data.folder ?? ''))) throw refuse('A declared folder is shared by its package (`access`) and hidden or relabelled through an override, never by a stored grant.', 'folder', 'declared_folder');
    const folder = await readFolder(engine, data.folder);
    if (!folder) throw refuse(`The folder '${data.folder}' does not exist.`, 'folder', 'not_found');
    data.owner_id = String(folder.owner_id);
    // A grant belongs to its folder's organization, whatever the caller sends: its principal is expanded there.
    const folderOrg = folder.organization_id != null && folder.organization_id !== '' ? String(folder.organization_id) : undefined;
    if (data.organization_id != null && data.organization_id !== '' && !same(data.organization_id, folderOrg)) {
      throw refuse('A grant belongs to its folder\'s organization; organization_id cannot name another one.', 'organization_id', 'organization_mismatch');
    }
    data.organization_id = folderOrg;
    await assertPrincipal(engine, data);
  });

  reg('beforeUpdate', LIST_FOLDER_GRANT_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    const previous = ctx.previous;
    if (!isRecord(data) || !isRecord(previous)) return;
    if (has(data, 'folder') && !same(data.folder, previous.folder)) throw refuse('A grant stays on its folder; delete it and grant again on the other folder.', 'folder', 'immutable');
    if (has(data, 'owner_id') && !isSystemSession(ctx) && !same(data.owner_id, previous.owner_id)) throw forbidden('A grant\'s owner is the folder\'s owner, stamped when the grant is saved.');
    if (has(data, 'principal_type') || has(data, 'principal')) {
      await assertPrincipal(engine, { principal_type: data.principal_type ?? previous.principal_type, principal: data.principal ?? previous.principal, organization_id: previous.organization_id });
    }
  });

  const reconcile = (_ctx: any, id: unknown) => {
    if (id == null) return Promise.resolve();
    return opts.grants.reconcileGrant(String(id)).then(() => undefined).catch((err: any) => {
      // A hook must not fail the operator's write, but the shares are then stale: say so.
      opts.logger?.warn?.('[list-folder] reconciling a folder grant failed — its shares may not match the grant until it is saved again (or a restart)', { grant: id, error: err?.message });
    });
  };
  reg('afterInsert', LIST_FOLDER_GRANT_OBJECT, (ctx) => reconcile(ctx, ctx.result?.id ?? ctx.input?.data?.id));
  reg('afterUpdate', LIST_FOLDER_GRANT_OBJECT, (ctx) => reconcile(ctx, ctx.result?.id ?? ctx.previous?.id ?? ctx.input?.id));
  reg('afterDelete', LIST_FOLDER_GRANT_OBJECT, async (ctx) => {
    const id = ctx.previous?.id ?? ctx.input?.id;
    if (id == null) return;
    await opts.grants.revokeGrant(String(id)).catch((err: any) => {
      opts.logger?.warn?.('[list-folder] withdrawing a deleted grant\'s shares failed — the boot sweep reclaims them', { grant: id, error: err?.message });
    });
  });

  // ── sys_list_folder_member (FF1c0) ─────────────────────────────────────
  reg('beforeInsert', LIST_FOLDER_MEMBER_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (!isRecord(data)) return;
    const folderId = String(data.folder ?? '');
    const key = listFolderKeyOf(folderId);
    let folderObject: string | undefined;
    let folderOrg: string | undefined;
    if (key) {
      // A declared folder's members: the folder is its package's, so there is no row to read.
      const declared = opts.declared?.declared(folderId);
      if (!declared) throw refuse(`The folder '${folderId}' is not declared by an enabled package.`, 'folder', 'not_found');
      folderObject = declared.object;
      data.owner_id = null;
    } else {
      const folder = await readFolder(engine, folderId);
      if (!folder) throw refuse(`The folder '${folderId}' does not exist.`, 'folder', 'not_found');
      if (folder.kind !== 'static') throw refuse('Only a static folder holds hand-picked records; a dynamic folder lists by its filter.', 'folder', 'not_static');
      folderObject = String(folder.object_name);
      data.owner_id = String(folder.owner_id);
      folderOrg = folder.organization_id != null && folder.organization_id !== '' ? String(folder.organization_id) : undefined;
    }
    if (typeof data.object_name !== 'string' || data.object_name === '') data.object_name = folderObject;
    if (data.object_name !== folderObject) throw refuse(`The folder lists '${folderObject}'; a member of it is a record of '${folderObject}', not '${String(data.object_name)}'.`, 'object_name', 'object_mismatch');
    if (typeof data.record_id !== 'string' || data.record_id === '') throw refuse('A member names its record (record_id).', 'record_id', 'required');
    // A stored folder's members belong to its organization, whatever the caller sends.
    if (folderOrg !== undefined) {
      if (data.organization_id != null && data.organization_id !== '' && !same(data.organization_id, folderOrg)) {
        throw refuse('A member belongs to its folder\'s organization; organization_id cannot name another one.', 'organization_id', 'organization_mismatch');
      }
      data.organization_id = folderOrg;
    }
  });
  reg('beforeUpdate', LIST_FOLDER_MEMBER_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (!isRecord(data)) return;
    for (const field of ['folder', 'object_name', 'record_id']) {
      if (has(data, field) && !same(data[field], ctx.previous?.[field])) throw refuse(`A member stays as it was saved (${field}); remove it and add the other record.`, field, 'immutable');
    }
    if (has(data, 'owner_id') && !isSystemSession(ctx) && !same(data.owner_id, ctx.previous?.owner_id)) throw forbidden('A member\'s owner is the folder\'s owner, stamped when the member is saved.');
  });

  // ── a purged record leaves every static folder it was in (FF-AC9) ──────
  // One hook pair with no object filter and the cheap early-out inside, as the
  // record-share cascade binds: an object that gains a folder an hour after boot
  // is covered on its very next delete. An ordinary delete captures a recycle-bin
  // entry, removes the row and DOES fire afterDelete; the member row must outlive
  // it, so the cascade asks "is the record live or in the bin?" (reconcileMembers)
  // before removing a membership, and a restore lists the record again.
  engine.registerHook('beforeDelete', async (ctx: any) => {
    if (isFolderObject(ctx?.object)) return;
    await stashAffectedRows(engine as any, String(ctx.object), ctx, opts.logger as any).catch(() => undefined);
  }, { packageId: LIST_FOLDER_HOOK_PACKAGE });
  engine.registerHook('afterDelete', async (ctx: any) => {
    const object = String(ctx?.object ?? '');
    if (object === '' || isFolderObject(object)) return;
    await purgeMembersOf(engine, object, ctx).catch((err: any) => {
      opts.logger?.warn?.('[list-folder] removing a purged record from its static folders failed — the boot sweep reclaims the rows', { object, error: err?.message });
    });
  }, { packageId: LIST_FOLDER_HOOK_PACKAGE });

  // ── sys_list_folder_override ───────────────────────────────────────────
  reg('beforeInsert', LIST_FOLDER_OVERRIDE_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (!isRecord(data)) return;
    if (!listFolderKeyOf(String(data.folder ?? ''))) throw refuse('An override names a declared folder (`pkg:<package>:<object>:<key>`). A folder you saved yourself you rename or delete directly.', 'folder', 'not_declared');
  });
  reg('beforeUpdate', LIST_FOLDER_OVERRIDE_OBJECT, async (ctx) => {
    const data = ctx.input?.data;
    if (isRecord(data) && has(data, 'folder') && !same(data.folder, ctx.previous?.folder)) throw refuse('An override stays on its declared folder.', 'folder', 'immutable');
  });
}

const isFolderObject = (object: unknown): boolean =>
  object === LIST_FOLDER_OBJECT || object === LIST_FOLDER_GRANT_OBJECT || object === LIST_FOLDER_OVERRIDE_OBJECT || object === LIST_FOLDER_MEMBER_OBJECT;

/**
 * The member rows of the records a delete took (FF-AC9). The ids come from the
 * shared before-hook stash; a delete whose rows were not resolved ahead of time
 * (no predicate, over the cap) asks about every member row of the object. The
 * question itself — does the record still exist, live or in the recycle bin — is
 * `reconcileMembers`, so an ordinary delete (which enters the bin) keeps its
 * members for a restore. Held inside the deleted record's organization.
 */
async function purgeMembersOf(engine: HookEngine, object: string, ctx: any): Promise<void> {
  const org = ctx?.session?.tenantId ?? ctx?.previous?.organization_id;
  if (!(await hasMembers(engine as any, object, org))) return;
  const affected = readAffectedRows(ctx);
  await reconcileMembers(engine as any, object, affected.kind === 'rows' ? affected.ids : undefined, org);
}

/** A grant's principal: a known type, a non-empty id, and a unit that exists. */
async function assertPrincipal(engine: HookEngine, data: Record<string, unknown>): Promise<void> {
  const type = String(data.principal_type ?? '');
  const principal = String(data.principal ?? '');
  if (!['user', 'team', 'business_unit', 'unit_and_subordinates', 'position'].includes(type)) {
    throw refuse(`'${type}' is not a principal a folder can be shared with: use user, team, business_unit, unit_and_subordinates or position.`, 'principal_type');
  }
  if (principal === '') throw refuse('A grant names its principal.', 'principal', 'required');
  if (type === 'business_unit' || type === 'unit_and_subordinates') {
    // Fenced to the grant's organization: a unit id of another organization answers as one that does not exist.
    const rows = await engine.find('sys_business_unit', { where: { id: principal }, limit: 1, context: systemOf(data.organization_id) });
    if (!Array.isArray(rows) || rows.length === 0) {
      throw refuse(`The business unit '${principal}' does not exist, so the folder cannot be shared with it. Create the unit (or its root) first.`, 'principal', 'not_found');
    }
  }
}

/**
 * A deleted folder takes its grants, shares and children with it. The children
 * are deleted as the system (the caller's right to delete every node was judged
 * in `beforeDelete`); each child's own `afterDelete` carries the rule one level
 * down, so the whole subtree goes.
 */
async function removeFolderDependents(engine: HookEngine, opts: ListFolderHookOptions, folderId: string, previous: unknown): Promise<void> {
  const system = systemOf(isRecord(previous) ? previous.organization_id : undefined);
  await opts.grants.revokeFolder(folderId).catch(() => undefined);
  await engine.delete(LIST_FOLDER_GRANT_OBJECT, { where: { folder: folderId }, multi: true, context: system }).catch(() => undefined);
  // A static folder's members go with it: `folder` is text, so no foreign key does it (FF-AC9).
  await engine.delete(LIST_FOLDER_MEMBER_OBJECT, { where: { folder: folderId }, multi: true, context: system }).catch(() => undefined);
  // Page by deleting: each pass removes the page it read, so the next read starts at the rest.
  for (;;) {
    const children = (await engine.find(LIST_FOLDER_OBJECT, { where: { parent: folderId }, limit: PAGE, orderBy: [{ field: 'id', order: 'asc' }], context: system })) as any[];
    if (!Array.isArray(children) || children.length === 0) return;
    for (const child of children) await engine.delete(LIST_FOLDER_OBJECT, { where: { id: String(child.id) }, context: system });
    if (children.length < PAGE) return;
  }
}

/**
 * The caller guard (see the module header): grants and members are written by
 * the folder's owner or a `manage_list_folders` holder; overrides by a holder only.
 */
export function buildListFolderGuard(engine: HookEngine): (ctx: any, next: () => Promise<void>) => Promise<void> {
  return async function listFolderGuard(ctx, next) {
    const object = ctx.object;
    if (object !== LIST_FOLDER_GRANT_OBJECT && object !== LIST_FOLDER_OVERRIDE_OBJECT && object !== LIST_FOLDER_MEMBER_OBJECT) return next();
    const op = String(ctx.operation);
    if (op === 'find' || op === 'findOne' || op === 'count' || op === 'aggregate') return next();
    const exec = ctx.context as any;
    if (exec?.isSystem) return next();
    const caps: string[] = Array.isArray(exec?.systemPermissions) ? exec.systemPermissions : [];
    const admin = caps.includes(LIST_FOLDER_ADMIN_CAPABILITY);
    if (admin) return next();
    if (object === LIST_FOLDER_OVERRIDE_OBJECT) {
      throw forbidden(`Hiding or relabelling a package's folder takes the ${LIST_FOLDER_ADMIN_CAPABILITY} capability.`);
    }
    // A grant or a member: its folder's owner (an `edit` grantee writes members through the folder doors).
    const userId = exec?.userId != null ? String(exec.userId) : undefined;
    let folderId: unknown = isRecord(ctx.data) ? (ctx.data as any).folder : undefined;
    if (folderId == null) {
      // The grant a by-id or predicate write targets: the engine's own dispatch reading, never a guess at option slots.
      const bag = isRecord(ctx.options) ? (ctx.options as Record<string, unknown>) : undefined;
      const dispatch = op === 'delete'
        ? resolveEngineDeleteDispatch(bag)
        : resolveEngineUpdateDispatch((isRecord(ctx.data) ? ctx.data : {}) as Record<string, unknown>, bag);
      const where = dispatch.kind === 'by-id' ? { id: String(dispatch.id) } : (isRecord(ctx.ast?.where) ? ctx.ast.where : undefined);
      if (where) {
        const rows = await engine.find(object, { where, limit: 1, context: SYSTEM_CTX });
        folderId = Array.isArray(rows) && rows[0] ? rows[0].folder : undefined;
      }
    }
    const folder = await readFolder(engine, folderId);
    if (!folder || userId === undefined || !same(folder.owner_id, userId)) {
      throw forbidden(`Only a folder's owner (or a holder of ${LIST_FOLDER_ADMIN_CAPABILITY}) shares it or changes who it is shared with.`);
    }
    return next();
  };
}
