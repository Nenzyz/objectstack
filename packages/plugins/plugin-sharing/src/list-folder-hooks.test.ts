// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D1, D5, D7 and FF-AC1–FF-AC3, FF-AC5 at the engine door: who may
 * write a folder and its grants, what a folder row must satisfy, and what a
 * delete takes with it. The sharing middleware, the folder guard and the row
 * hooks are bound exactly as the plugin binds them.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { bootFolderHarness, member, SYSTEM, ORG, type FolderHarness } from './list-folder-testkit.js';
import { bindRecipientMembershipRecompute } from './recipient-membership-recompute.js';

let h: FolderHarness;
afterEach(async () => { if (h) await h.close(); });

const ctxOf = (userId: string, caps: string[] = []) => member(userId, { systemPermissions: caps });
const DECLARED = 'pkg:app.fixture:ff_fixture_account:by_type';
const declared = { declared: (id: string) => (id === DECLARED ? { object: 'ff_fixture_account' } : undefined) };

async function boot() {
  h = await bootFolderHarness();
  h.enforce(declared);
  bindRecipientMembershipRecompute(h.ql as never, h.rules as never, undefined, undefined, h.grants);
  const save = (userId: string, data: Record<string, unknown>, caps: string[] = []) =>
    h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: 'ff_fixture_account', kind: 'dynamic', filter: { type: 'a' }, label: 'F', ...data }, { context: ctxOf(userId, caps) } as never) as Promise<any>;
  const grantTo = (userId: string, data: Record<string, unknown>, caps: string[] = []) =>
    h.ql.insert('sys_list_folder_grant', { organization_id: ORG, access: 'read', ...data }, { context: ctxOf(userId, caps) } as never) as Promise<any>;
  return { save, grantTo };
}

describe('saving a folder (FF-AC1, FF-AC2)', () => {
  it('stamps the owner from the caller and keeps it private by default', async () => {
    const { save } = await boot();
    const f = await save('alice', {});
    expect((await h.row('sys_list_folder', f.id)).owner_id).toBe('alice');
    expect(await h.readableFolders('alice')).toEqual([f.id]);
    for (const other of ['bob', 'carol', 'dave']) expect(await h.readableFolders(other)).toEqual([]);
  });

  it('refuses a folder created in another user\'s name', async () => {
    const { save } = await boot();
    await expect(save('alice', { owner_id: 'bob' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('refuses a dynamic folder with no filter, a static one with a filter, and a filter on a field the object lacks', async () => {
    const { save } = await boot();
    await expect(save('alice', { filter: null })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(save('alice', { kind: 'static', filter: { type: 'a' } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(save('alice', { filter: { nope: 1 } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'filter.nope' })] });
  });

  it('accepts a nested filter at depth (FF-AC11, stored half)', async () => {
    const { save } = await boot();
    const filter = { $and: [{ type: 'a' }, { $or: [{ region: 'eu' }, { region: 'na' }] }, { $not: { name: 'x' } }] };
    const f = await save('alice', { filter });
    expect(JSON.parse((await h.row('sys_list_folder', f.id)).filter)).toEqual(filter);
  });

  it('refuses a dotted related path with the engine\'s own message, and walks the nested-relation form', async () => {
    const { save } = await boot();
    // The engine serves { account: { type } } and refuses the dotted 'account.type' at every read, so a save refuses it too.
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { 'account.type': 'a' } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [expect.objectContaining({ field: 'filter.account.type', message: expect.stringContaining('Nest the condition beneath the relation field') })],
    });
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { account: { type: 'a' } } })).resolves.toBeTruthy();
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { $or: [{ name: 'x' }, { account: { $and: [{ type: 'a' }, { region: 'eu' }] } }] } })).resolves.toBeTruthy();
    // an unknown inner field fails at save, by name
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { account: { nope: 'a' } } })).rejects.toMatchObject({ fields: [expect.objectContaining({ field: 'filter.account.nope' })] });
    // an operator on the lookup itself is not a nested relation
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { account: { $ne: null } } })).resolves.toBeTruthy();
    // a dotted path that cannot resolve keeps its by-name refusal
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { 'account.nope': 'a' } })).rejects.toMatchObject({ fields: [expect.objectContaining({ field: 'filter.account.nope' })] });
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { 'name.x': 'a' } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('nesting (FF-AC5, D5)', () => {
  it('a folder nests under a folder of the same object, never another object, never itself, never a cycle', async () => {
    const { save } = await boot();
    const a = await save('alice', { label: 'A' });
    const b = await save('alice', { label: 'B', parent: a.id });
    expect((await h.row('sys_list_folder', b.id)).parent).toBe(a.id);
    await expect(save('alice', { parent: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const lead = await save('alice', { object_name: 'ff_fixture_lead', filter: { name: 'x' } });
    await expect(save('alice', { parent: lead.id })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(h.ql.update('sys_list_folder', { parent: b.id }, { where: { id: a.id }, context: ctxOf('alice') } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(h.ql.update('sys_list_folder', { parent: a.id }, { where: { id: a.id }, context: ctxOf('alice') } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('a user folder may sit under a declared folder of the same object', async () => {
    const { save } = await boot();
    const f = await save('alice', { parent: DECLARED });
    expect((await h.row('sys_list_folder', f.id)).parent).toBe(DECLARED);
    await expect(save('alice', { parent: 'pkg:app.fixture:ff_fixture_account:missing' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(save('alice', { object_name: 'ff_fixture_lead', filter: { name: 'x' }, parent: DECLARED })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('owner, object and kind are fixed after the first save', async () => {
    const { save } = await boot();
    const f = await save('alice', {});
    await expect(h.ql.update('sys_list_folder', { owner_id: 'bob' }, { where: { id: f.id }, context: ctxOf('alice') } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(h.ql.update('sys_list_folder', { object_name: 'ff_fixture_lead' }, { where: { id: f.id }, context: ctxOf('alice') } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(h.ql.update('sys_list_folder', { kind: 'static' }, { where: { id: f.id }, context: ctxOf('alice') } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('grants (FF-AC3)', () => {
  it('the owner shares with her team: bob uses the folder but cannot rename, re-filter or delete it', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    await grantTo('alice', { folder: f.id, principal_type: 'team', principal: 'team_sales' });
    expect(await h.sharesOn(f.id)).toEqual(['bob:read']);
    expect(await h.readableFolders('bob')).toEqual([f.id]);
    for (const patch of [{ label: 'Renamed' }, { filter: { type: 'b' } }]) {
      await expect(h.ql.update('sys_list_folder', patch, { where: { id: f.id }, context: ctxOf('bob') } as never)).rejects.toBeTruthy();
    }
    await expect(h.ql.delete('sys_list_folder', { where: { id: f.id }, context: ctxOf('bob') } as never)).rejects.toBeTruthy();
    expect((await h.row('sys_list_folder', f.id)).label).toBe('F');
  });

  it('edit to a position: dave renames, re-filters and moves it, but cannot delete it', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    const root = await save('alice', { label: 'Root' });
    await grantTo('alice', { folder: f.id, principal_type: 'position', principal: 'supervisor', access: 'edit' });
    // dave nests under a folder he can change: a parent is judged as the caller (F2)
    await grantTo('alice', { folder: root.id, principal_type: 'position', principal: 'supervisor', access: 'edit' });
    await h.ql.update('sys_list_folder', { label: 'Renamed', filter: { type: 'b' } }, { where: { id: f.id }, context: ctxOf('dave') } as never);
    await h.ql.update('sys_list_folder', { parent: root.id }, { where: { id: f.id }, context: ctxOf('dave') } as never);
    const after = await h.row('sys_list_folder', f.id);
    expect(after.label).toBe('Renamed');
    expect(after.parent).toBe(root.id);
    await expect(h.ql.delete('sys_list_folder', { where: { id: f.id }, context: ctxOf('dave') } as never)).rejects.toBeTruthy();
  });

  it('a unit_and_subordinates grant on the root reaches carol; revoking removes access at the next read', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    const g = await grantTo('alice', { folder: f.id, principal_type: 'unit_and_subordinates', principal: 'bu_root' });
    expect(await h.readableFolders('carol')).toEqual([f.id]);
    await h.ql.delete('sys_list_folder_grant', { where: { id: g.id }, context: ctxOf('alice') } as never);
    expect(await h.readableFolders('carol')).toEqual([]);
    expect(await h.sharesOn(f.id)).toEqual([]);
  });

  it('moving bob out of the team removes his access (membership recompute through the real hooks)', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    await grantTo('alice', { folder: f.id, principal_type: 'team', principal: 'team_sales' });
    await h.ql.delete('sys_team_member', { where: { id: 'tm_bob' }, context: SYSTEM } as never);
    expect(await h.readableFolders('bob')).toEqual([]);
  });

  it('only the owner (or a manage_list_folders holder) writes the grants; the grant\'s owner is stamped from the folder', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    await expect(grantTo('bob', { folder: f.id, principal_type: 'user', principal: 'bob' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const g = await grantTo('alice', { folder: f.id, principal_type: 'user', principal: 'dave', owner_id: 'bob' });
    expect((await h.row('sys_list_folder_grant', g.id)).owner_id).toBe('alice');
    const viaAdmin = await grantTo('carol', { folder: f.id, principal_type: 'user', principal: 'bob' }, ['manage_list_folders']);
    expect(viaAdmin.id).toBeTruthy();
  });

  it('refuses a grant on a missing folder, on a declared folder, to an unknown unit, and of a type that does not exist', async () => {
    const { save, grantTo } = await boot();
    const f = await save('alice', {});
    await expect(grantTo('alice', { folder: 'nope', principal_type: 'user', principal: 'bob' }, ['manage_list_folders'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(grantTo('alice', { folder: DECLARED, principal_type: 'user', principal: 'bob' }, ['manage_list_folders'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(grantTo('alice', { folder: f.id, principal_type: 'unit_and_subordinates', principal: 'bu_missing' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'principal' })] });
    await expect(grantTo('alice', { folder: f.id, principal_type: 'queue', principal: 'q' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('the grant table is the one door (D1)', () => {
  it('refuses a manual record share on a folder, by the owner and by the system alike; the materialiser\'s source passes', async () => {
    const { save } = await boot();
    const f = await save('alice', {});
    for (const context of [ctxOf('alice'), SYSTEM]) {
      await expect(h.sharing.grant({ object: 'sys_list_folder', recordId: f.id, recipientId: 'bob', accessLevel: 'read' }, context)).rejects.toThrow(/shared through its grants/);
    }
    await expect(h.sharing.grant({ object: 'sys_list_folder', recordId: f.id, recipientId: 'bob', accessLevel: 'read', source: 'list_folder', sourceId: 'g1' }, SYSTEM)).resolves.toBeTruthy();
  });
});

describe('deleting (FF-AC5)', () => {
  it('an owner deletes a folder with its subtree, grants and shares', async () => {
    const { save, grantTo } = await boot();
    const a = await save('alice', { label: 'A' });
    const b = await save('alice', { label: 'B', parent: a.id });
    const c = await save('alice', { label: 'C', parent: b.id });
    await grantTo('alice', { folder: b.id, principal_type: 'team', principal: 'team_sales' });
    expect(await h.sharesOn(b.id)).toEqual(['bob:read']);
    await h.ql.delete('sys_list_folder', { where: { id: a.id }, context: ctxOf('alice') } as never);
    for (const id of [a.id, b.id, c.id]) expect(await h.row('sys_list_folder', id)).toBeUndefined();
    expect(await h.sharesOn(b.id)).toEqual([]);
    expect(((await h.driver.find('sys_list_folder_grant', {} as never)) as any[]).length).toBe(0);
  });

  it('refuses the delete and names the blocking folder when someone else\'s folder sits in the subtree', async () => {
    const { save, grantTo } = await boot();
    const a = await save('alice', { label: 'Parent' });
    await grantTo('alice', { folder: a.id, principal_type: 'user', principal: 'bob', access: 'edit' });
    const child = await save('bob', { label: 'Bobs child', parent: a.id });
    await expect(h.ql.delete('sys_list_folder', { where: { id: a.id }, context: ctxOf('alice') } as never)).rejects.toThrow(/Bobs child/);
    expect(await h.row('sys_list_folder', a.id)).toBeTruthy();
    expect(await h.row('sys_list_folder', child.id)).toBeTruthy();
  });
});

describe('overrides (D5)', () => {
  it('only a manage_list_folders holder hides or relabels a declared folder, and only a declared id', async () => {
    await boot();
    const write = (userId: string, data: Record<string, unknown>, caps: string[] = []) =>
      h.ql.insert('sys_list_folder_override', { organization_id: ORG, ...data }, { context: ctxOf(userId, caps) } as never) as Promise<any>;
    await expect(write('alice', { folder: DECLARED, hidden: true })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(write('alice', { folder: 'not-declared', hidden: true }, ['manage_list_folders'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const o = await write('alice', { folder: DECLARED, hidden: true, label_override: 'Renamed' }, ['manage_list_folders']);
    expect(o.id).toBeTruthy();
  });
});
