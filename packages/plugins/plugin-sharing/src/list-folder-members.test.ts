// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D1, D6 and FF-AC9, FF-AC10 (static half), at the service and door
 * level, over a real ObjectQL on SQLite with the engine's recycle bin and the
 * `FolderMemberIds` leaf: create a static folder, add and remove members,
 * adding twice keeps one, a delete hides the record and a restore brings it
 * back, a purge removes the row, deleting the folder removes its members, and
 * membership edits need `edit` on the folder (owner or edit grantee; a
 * read-only grantee cannot; a stranger sees nothing).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { bootFolderHarness, member, ORG, SYSTEM, type FolderHarness } from './list-folder-testkit.js';
import { ListFolderService, ListFolderRefusal, isUniqueViolation } from './list-folder-service.js';
import { declaredListFolderId } from '@objectstack/spec/ui';

let h: FolderHarness;
let svc: ListFolderService;
afterEach(async () => { if (h) await h.close(); });

const PKG = 'app.fixture';
const OBJ = 'ff_fixture_account';
const alice = () => member('alice');
const bob = () => member('bob');
const carol = () => member('carol');
const dave = () => member('dave');

async function boot() {
  h = await bootFolderHarness();
  const registry = (h.ql as any).registry;
  registry.registerItem(
    'view',
    { name: OBJ, object: OBJ, listFolders: { picked: { label: 'Picked', kind: 'static', access: [{ principal_type: 'user', principal: 'bob', access: 'edit' }, { principal_type: 'user', principal: 'carol', access: 'read' }] } } },
    'name',
    PKG,
  );
  svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
  for (const [id, name, region] of [['a1', 'Acme', 'eu'], ['a2', 'Apex', 'na'], ['a3', 'Alto', 'eu'], ['a4', 'Aria', 'na']] as const) {
    await h.raw(OBJ, { id, name, region, type: 'a', owner_id: 'alice' });
  }
  const make = async (kind: 'static' | 'dynamic' = 'static') => (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, kind, label: 'Mine', ...(kind === 'dynamic' ? { filter: { type: 'a' } } : {}) }, { context: alice() } as never)) as any;
  const grant = (folder: string, user: string, access: 'read' | 'edit') =>
    h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder, principal_type: 'user', principal: user, access }, { context: alice() } as never);
  /** What `folder=<id>` lists for `ctx`: the composed leaf ANDed into the caller's own read. */
  const listed = async (folderId: string, ctx = alice()): Promise<string[]> => {
    const { condition } = await svc.compose(OBJ, folderId, ctx);
    const rows = (await h.ql.find(OBJ, { where: condition as never, context: ctx } as never)) as any[];
    return rows.map((r) => String(r.id)).sort();
  };
  const memberRows = async (folderId: string) => ((await h.driver.find('sys_list_folder_member', {} as never)) as any[]).filter((r) => r.folder === folderId);
  return { make, grant, listed, memberRows };
}

describe('FF-AC9 — a static folder\'s members', () => {
  it('the owner adds records, and the folder lists exactly them', async () => {
    const { make, listed } = await boot();
    const f = await make();
    expect(await listed(f.id)).toEqual([]);
    expect(await svc.addMembers(f.id, ['a1', 'a3'], alice())).toEqual({ added: 2, already: 0 });
    expect(await listed(f.id)).toEqual(['a1', 'a3']);
    expect((await svc.listMembers(f.id, {}, alice())).record_ids).toEqual(['a1', 'a3']);
  });

  it('adding a record twice keeps one membership, also in a race', async () => {
    const { make, memberRows, listed } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1'], alice());
    expect(await svc.addMembers(f.id, ['a1', 'a2'], alice())).toEqual({ added: 1, already: 1 });
    await Promise.all([svc.addMembers(f.id, ['a4'], alice()), svc.addMembers(f.id, ['a4'], alice())]);
    expect((await memberRows(f.id)).map((r) => r.record_id).sort()).toEqual(['a1', 'a2', 'a4']);
    expect(await listed(f.id)).toEqual(['a1', 'a2', 'a4']);
  });

  it('removing members removes them from the list; removing a non-member is a no-op', async () => {
    const { make, listed } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2', 'a3'], alice());
    expect(await svc.removeMembers(f.id, ['a2', 'a4'], alice())).toEqual({ removed: 1 });
    expect(await listed(f.id)).toEqual(['a1', 'a3']);
  });

  it('refuses to add a record the caller cannot find in that object, naming it', async () => {
    const { make } = await boot();
    const f = await make();
    await expect(svc.addMembers(f.id, ['a1', 'nope'], alice())).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect((await svc.listMembers(f.id, {}, alice())).record_ids).toEqual([]);
  });

  it('a dynamic folder takes no members (400)', async () => {
    const { make } = await boot();
    const f = await make('dynamic');
    await expect(svc.addMembers(f.id, ['a1'], alice())).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
  });

  it('a request names records as a non-empty list of ids', async () => {
    const { make } = await boot();
    const f = await make();
    for (const bad of [undefined, [], [''], [1], 'a1']) {
      await expect(svc.addMembers(f.id, bad, alice())).rejects.toBeInstanceOf(ListFolderRefusal);
    }
  });

  it('a delete hides the record from the folder, a restore brings it back, a purge removes the row', async () => {
    const { make, listed, memberRows } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2'], alice());
    // An ordinary delete enters the recycle bin: the row is gone, the membership stays.
    await h.ql.delete(OBJ, { where: { id: 'a1' }, context: SYSTEM } as never);
    expect(await listed(f.id)).toEqual(['a2']);
    expect((await memberRows(f.id)).map((r) => r.record_id).sort(), 'kept while the record is in the bin').toEqual(['a1', 'a2']);
    const bin = await (h.ql as any).listRecycleBin(OBJ, { context: SYSTEM });
    expect(bin.entries).toHaveLength(1);
    await (h.ql as any).restore(bin.entries[0].id, { context: SYSTEM });
    expect(await listed(f.id), 'a restore lists it again').toEqual(['a1', 'a2']);
    // Delete again, then purge the entry: the row goes.
    await h.ql.delete(OBJ, { where: { id: 'a1' }, context: SYSTEM } as never);
    const again = await (h.ql as any).listRecycleBin(OBJ, { context: SYSTEM });
    await (h.ql as any).purge(again.entries[0].id, { context: SYSTEM });
    expect((await memberRows(f.id)).map((r) => r.record_id)).toEqual(['a2']);
  });

  it('a permanent delete removes the record\'s memberships at once', async () => {
    const { make, memberRows } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2'], alice());
    await h.ql.delete(OBJ, { where: { id: 'a1' }, permanent: true, context: SYSTEM } as never);
    expect((await memberRows(f.id)).map((r) => r.record_id)).toEqual(['a2']);
  });

  it('deleting the folder removes its memberships', async () => {
    const { make, memberRows } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2'], alice());
    await svc.deleteFolder(f.id, alice());
    expect(await memberRows(f.id)).toEqual([]);
  });

  it('the boot sweep removes the members of a folder that no longer exists', async () => {
    const { memberRows } = await boot();
    await h.raw('sys_list_folder_member', { id: 'orphan', folder: 'gone', object_name: OBJ, record_id: 'a1' });
    expect(await svc.sweepOrphanMembers()).toBe(1);
    expect(await memberRows('gone')).toEqual([]);
  });
});

describe('FF-AC9 — membership edits need edit on the folder (FF-AC10: through the service, as two users)', () => {
  it('an edit grantee adds and removes; a read-only grantee cannot (403) but lists; a stranger is 404', async () => {
    const { make, grant, listed } = await boot();
    const f = await make();
    await grant(f.id, 'bob', 'edit');
    await grant(f.id, 'carol', 'read');
    expect(await svc.addMembers(f.id, ['a1'], bob())).toEqual({ added: 1, already: 0 });
    await expect(svc.addMembers(f.id, ['a2'], carol())).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    await expect(svc.removeMembers(f.id, ['a1'], carol())).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await listed(f.id, carol())).toEqual(['a1']);
    await expect(svc.addMembers(f.id, ['a2'], dave())).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(svc.listMembers(f.id, {}, dave())).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(await svc.removeMembers(f.id, ['a1'], bob())).toEqual({ removed: 1 });
  });

  it('the data door cannot be used around the doors: a non-owner\'s direct write is refused', async () => {
    const { make, grant } = await boot();
    const f = await make();
    await grant(f.id, 'bob', 'edit');
    await expect(h.ql.insert('sys_list_folder_member', { folder: f.id, object_name: OBJ, record_id: 'a1' }, { context: bob() } as never)).rejects.toThrow(/owner/i);
  });

  it('a member row is stamped with its folder\'s owner and organization, and cannot name another object', async () => {
    const { make } = await boot();
    const f = await make();
    const row = (await h.ql.insert('sys_list_folder_member', { folder: f.id, object_name: OBJ, record_id: 'a1' }, { context: alice() } as never)) as any;
    expect(row.owner_id).toBe('alice');
    expect(row.organization_id).toBe(ORG);
    await expect(h.ql.insert('sys_list_folder_member', { folder: f.id, object_name: 'ff_fixture_lead', record_id: 'x' }, { context: alice() } as never)).rejects.toThrow(/lists/);
  });

  it('a static folder a package declares: an edit grantee adds, a read grantee lists, members carry the pkg: key', async () => {
    await boot();
    const id = declaredListFolderId(PKG, OBJ, 'picked');
    expect(await svc.addMembers(id, ['a1', 'a2'], bob())).toEqual({ added: 2, already: 0 });
    await expect(svc.addMembers(id, ['a3'], carol())).rejects.toMatchObject({ status: 403 });
    const { condition } = await svc.compose(OBJ, id, carol());
    const rows = (await h.ql.find(OBJ, { where: condition as never, context: carol() } as never)) as any[];
    expect(rows.map((r) => r.id).sort()).toEqual(['a1', 'a2']);
  });

  it('another organization\'s membership row is never listed (the organization fence on the leaf, operator ruling Q1)', async () => {
    const { make, listed } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1'], alice());
    await h.driver.create('sys_list_folder_member', { id: 'foreign', organization_id: 'org_b', folder: f.id, object_name: OBJ, record_id: 'a2' } as never);
    expect(await listed(f.id)).toEqual(['a1']);
  });

  it('narrows, never widens: a record the caller cannot read is not listed by a folder', async () => {
    const { make, listed } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2'], alice());
    // carol gets read of the folder, and her own read of the object stays what it is (public_read_write here): the folder adds nothing she lacked.
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'carol', access: 'read' }, { context: alice() } as never);
    expect(await listed(f.id, carol())).toEqual(['a1', 'a2']);
  });
});

describe('FF1c0 review fixes', () => {
  it('M1: listMembers never returns the id of a record outside the caller\'s own read scope', async () => {
    const { make, grant } = await boot();
    // carol reads only her own rows (a read scope the folder cannot widen).
    h.ql.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object === OBJ && ['find', 'count', 'findOne'].includes(ctx.operation) && ctx.context?.userId === 'carol') {
        ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, { owner_id: 'carol' }] } : { owner_id: 'carol' } };
      }
      await next();
    }, { object: '*' } as never);
    await h.raw(OBJ, { id: 'a5', name: 'Carol Co', region: 'eu', type: 'a', owner_id: 'carol' });
    const f = await make();
    await grant(f.id, 'carol', 'read');
    await svc.addMembers(f.id, ['a1', 'a2', 'a5'], alice());
    expect((await svc.listMembers(f.id, {}, alice())).record_ids).toEqual(['a1', 'a2', 'a5']);
    expect((await svc.listMembers(f.id, {}, carol())).record_ids).toEqual(['a5']);
  });

  it('H1/N2: a static folder composes with a tokenized filter (current_user_id) through the real service and the engine', async () => {
    const { make, memberRows } = await boot();
    const f = await make();
    await svc.addMembers(f.id, ['a1', 'a2', 'a3'], alice());
    expect((await memberRows(f.id)).length).toBe(3);
    await h.raw(OBJ, { id: 'a6', name: 'Bob Co', region: 'eu', type: 'a', owner_id: 'bob' });
    await svc.addMembers(f.id, ['a6'], alice());
    const { condition } = await svc.compose(OBJ, f.id, alice());
    const where = { $and: [condition, { owner_id: '{current_user_id}' }] };
    const rows = (await h.ql.find(OBJ, { where: where as never, context: alice() } as never)) as any[];
    expect(rows.map((r) => r.id).sort()).toEqual(['a1', 'a2', 'a3']);
    expect(await h.ql.count(OBJ, { where: where as never, context: alice() } as never)).toBe(3);
  });

  it('M3: only a unique-index violation counts as "already"; NOT NULL / check / FK faults surface', async () => {
    expect(isUniqueViolation(new Error('UNIQUE constraint failed: sys_list_folder_member.folder'))).toBe(true);
    expect(isUniqueViolation(new Error('duplicate key value violates unique constraint "x"'))).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error('boom'), { code: '23505' }))).toBe(true);
    expect(isUniqueViolation(new Error('NOT NULL constraint failed: sys_list_folder_member.record_id'))).toBe(false);
    expect(isUniqueViolation(new Error('CHECK constraint failed: x'))).toBe(false);
    expect(isUniqueViolation(new Error('FOREIGN KEY constraint failed'))).toBe(false);

    const { make, memberRows } = await boot();
    const f = await make();
    const real = h.ql.insert.bind(h.ql);
    const spy = vi.spyOn(h.ql, 'insert');
    spy.mockImplementation(((object: string, data: any, opts: any) =>
      object === 'sys_list_folder_member' ? Promise.reject(new Error('NOT NULL constraint failed: sys_list_folder_member.record_id')) : real(object, data, opts)) as never);
    await expect(svc.addMembers(f.id, ['a1'], alice())).rejects.toThrow(/NOT NULL/);
    // A unique violation with no row behind it is also a real fault.
    spy.mockImplementation(((object: string, data: any, opts: any) =>
      object === 'sys_list_folder_member' ? Promise.reject(new Error('UNIQUE constraint failed: x')) : real(object, data, opts)) as never);
    await expect(svc.addMembers(f.id, ['a1'], alice())).rejects.toThrow(/UNIQUE/);
    spy.mockRestore();
    expect(await memberRows(f.id)).toEqual([]);
  });
});
