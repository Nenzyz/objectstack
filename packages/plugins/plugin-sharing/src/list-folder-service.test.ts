// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D2, D5, D10 and FF-AC1, FF-AC2, FF-AC5, FF-AC7, FF-AC8, FF-AC11: the
 * folder service — the union of declared and stored folders, what each caller
 * sees, what a folder composes to, favourites — over a fixture package that
 * declares a two-level set, a nested folder and a static folder.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { bootFolderHarness, member, ORG, type FolderHarness } from './list-folder-testkit.js';
import { ListFolderService, ListFolderRefusal } from './list-folder-service.js';
import { declaredListFolderId } from '@objectstack/spec/ui';

let h: FolderHarness;
let svc: ListFolderService;
afterEach(async () => { if (h) await h.close(); });

const PKG = 'app.fixture';
const OBJ = 'ff_fixture_account';
const id = (key: string, object = OBJ) => declaredListFolderId(PKG, object, key);
const ctxOf = (userId: string, extra: Record<string, unknown> = {}) => member(userId, extra);

const NESTED = { $and: [{ type: 'a' }, { $or: [{ region: 'eu' }, { region: 'na' }] }, { $not: { name: 'x' } }] };

async function boot(listFolders: Record<string, unknown> = {}) {
  h = await bootFolderHarness();
  const registry = (h.ql as any).registry;
  registry.registerItem(
    'view',
    {
      name: OBJ,
      object: OBJ,
      listFolders: {
        by_type: { label: { en: 'By type', uk: 'За типом', ru: 'По типу' }, kind: 'dynamic', filter: { type: { $ne: null } }, favorite: true },
        by_type_a: { label: 'Type A', parent: 'by_type', kind: 'dynamic', filter: { type: 'a' } },
        by_type_b: { label: 'Type B', parent: 'by_type', kind: 'dynamic', filter: { type: 'b' } },
        nested: { label: 'Nested', kind: 'dynamic', filter: NESTED },
        picked: { label: 'Picked', kind: 'static' },
        sales_only: { label: 'Sales only', kind: 'dynamic', filter: { region: 'eu' }, access: [{ principal_type: 'team', principal: 'team_sales', access: 'read' }] },
        mine: { label: 'Mine', kind: 'dynamic', filter: { owner_id: '{current_user_id}' } },
        ...listFolders,
      },
    },
    'name',
    PKG,
  );
  svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
  const save = (userId: string, data: Record<string, unknown>) =>
    h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, kind: 'dynamic', filter: { type: 'a' }, label: 'Saved', ...data }, { context: ctxOf(userId) } as never) as Promise<any>;
  return { save };
}

const labels = (nodes: Array<{ label: string }>) => nodes.map((n) => n.label);

describe('the union read (D5, FF-AC8)', () => {
  it('every member of the organization sees the declared set; sales_only only the team', async () => {
    await boot();
    const alice = await svc.list(OBJ, ctxOf('alice'));
    expect(labels(alice)).toEqual(['By type', 'Mine', 'Nested', 'Picked', 'Sales only', 'Type A', 'Type B']);
    const carol = await svc.list(OBJ, ctxOf('carol'));
    expect(labels(carol)).not.toContain('Sales only');
    expect(labels(carol)).toContain('Nested');
  });

  it('keeps the two-level parent chain and ids of the form pkg:<package>:<object>:<key>', async () => {
    await boot();
    const nodes = await svc.list(OBJ, ctxOf('alice'));
    const a = nodes.find((n) => n.label === 'Type A')!;
    expect(a.id).toBe(id('by_type_a'));
    expect(a.parent).toBe(id('by_type'));
    expect(nodes.find((n) => n.label === 'By type')!.parent).toBeNull();
    expect(nodes.every((n) => n.declared)).toBe(true);
  });

  it('labels in the caller\'s locale: en, uk and ru', async () => {
    await boot();
    for (const [locale, expected] of [['en', 'By type'], ['uk', 'За типом'], ['ru', 'По типу'], ['uk-UA', 'За типом'], ['de', 'By type']] as const) {
      const nodes = await svc.list(OBJ, ctxOf('alice', { locale }));
      expect(nodes.find((n) => n.id === id('by_type'))!.label, locale).toBe(expected);
    }
  });

  it('a non-admin cannot rename, re-filter, move or delete a declared folder: no such action is offered', async () => {
    await boot();
    const node = (await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === id('by_type_a'))!;
    expect(node.actions).toEqual(['copy']);
    const admin = (await svc.list(OBJ, ctxOf('alice', { systemPermissions: ['manage_list_folders'] }))).find((n) => n.id === id('by_type_a'))!;
    expect(admin.actions).toEqual(['copy', 'rename', 'hide']);
  });

  it('Rename on a declared folder is offered to a manage_list_folders holder only, (ADR-0159 D5, FF-AC8)', async () => {
    await boot();
    const target = id('by_type_a');
    const adminCtx = ctxOf('alice', { systemPermissions: ['manage_list_folders'] });
    expect((await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === target)!.actions).not.toContain('rename');
    expect((await svc.list(OBJ, adminCtx)).find((n) => n.id === target)!.actions).toContain('rename');
    expect((await svc.get(target, adminCtx))!.actions).toContain('rename');
  });

  it('serves nested filters as declared; FilterCondition, no flattening (FF-AC11, declared half)', async () => {
    await boot();
    const n = (await svc.list(OBJ, ctxOf('alice'))).find((x) => x.id === id('nested'))!;
    expect(n.filter).toEqual(NESTED);
  });

  it('a disabled package serves no folder', async () => {
    await boot();
    const registry = (h.ql as any).registry;
    registry.installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'ff' } as any, 'code');
    expect((await svc.list(OBJ, ctxOf('alice'))).length).toBeGreaterThan(0);
    registry.disablePackage(PKG);
    expect(await svc.list(OBJ, ctxOf('alice'))).toEqual([]);
    await expect(svc.compose(OBJ, id('by_type'), ctxOf('alice'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('overrides (D5)', () => {
  it('an administrator hides a declared folder: absent from the tree, 404 on compose', async () => {
    await boot();
    await h.raw('sys_list_folder_override', { id: 'o1', folder: id('by_type_b'), hidden: true });
    expect(labels(await svc.list(OBJ, ctxOf('bob')))).not.toContain('Type B');
    await expect(svc.compose(OBJ, id('by_type_b'), ctxOf('bob'))).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('a label override replaces the translated label; an override naming an undeclared id is ignored and swept', async () => {
    await boot();
    await h.raw('sys_list_folder_override', { id: 'o1', folder: id('by_type'), hidden: false, label_override: 'Kinds' });
    await h.raw('sys_list_folder_override', { id: 'o2', folder: 'pkg:app.gone:ff_fixture_account:x', hidden: true });
    expect((await svc.list(OBJ, ctxOf('alice', { locale: 'uk' }))).find((n) => n.id === id('by_type'))!.label).toBe('Kinds');
    expect(await svc.sweepOrphanOverrides()).toBe(1);
    expect(await h.row('sys_list_folder_override', 'o2')).toBeUndefined();
    expect(await h.row('sys_list_folder_override', 'o1')).toBeTruthy();
  });
});

describe('user folders in the union (FF-AC2, FF-AC5)', () => {
  it('a user folder is private: alice sees hers, bob does not', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Mine only' });
    expect(labels(await svc.list(OBJ, ctxOf('alice')))).toContain('Mine only');
    expect(labels(await svc.list(OBJ, ctxOf('bob')))).not.toContain('Mine only');
    await expect(svc.get(f.id, ctxOf('bob'))).resolves.toBeUndefined();
  });

  it('a user folder under a declared folder keeps its declared parent in the tree', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Under', parent: id('by_type') });
    const node = (await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === f.id)!;
    expect(node.parent).toBe(id('by_type'));
    expect(node.declared).toBe(false);
  });

  it('shows a child at the top level, never under a stub, when its parent is not readable', async () => {
    const { save } = await boot();
    const parent = await save('alice', { label: 'Parent' });
    const child = await save('alice', { label: 'Child', parent: parent.id });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: child.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never);
    const bobSees = await svc.list(OBJ, ctxOf('bob'));
    const node = bobSees.find((n) => n.id === child.id)!;
    expect(node.parent).toBeNull();
    expect(bobSees.find((n) => n.id === parent.id)).toBeUndefined();
  });

  it('access: the owner is owner, a read grantee read, an edit grantee edit; actions follow', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Shared' });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: ctxOf('alice') } as never);
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'position', principal: 'supervisor', access: 'edit' }, { context: ctxOf('alice') } as never);
    const of = async (u: string) => (await svc.list(OBJ, ctxOf(u))).find((n) => n.id === f.id)!;
    expect((await of('alice')).access).toBe('owner');
    expect((await of('alice')).actions).toEqual(expect.arrayContaining(['rename', 'refilter', 'move', 'delete', 'share', 'copy']));
    expect((await of('bob')).access).toBe('read');
    expect((await of('bob')).actions).toEqual(['copy']);
    expect((await of('dave')).access).toBe('edit');
    expect((await of('dave')).actions).toEqual(expect.arrayContaining(['rename', 'refilter', 'move']));
    expect((await of('dave')).actions).not.toContain('delete');
  });
});

describe('compose (D2, FF-AC1, FF-AC4)', () => {
  it('a dynamic folder composes to its own condition, nothing of its children or parent', async () => {
    await boot();
    const parent = await svc.compose(OBJ, id('by_type'), ctxOf('alice'));
    expect(parent.condition).toEqual({ type: { $ne: null } });
    const child = await svc.compose(OBJ, id('by_type_a'), ctxOf('alice'));
    expect(child.condition).toEqual({ type: 'a' });
  });

  it('leaves tokens unresolved for the engine to resolve as the reader', async () => {
    await boot();
    expect((await svc.compose(OBJ, id('mine'), ctxOf('bob'))).condition).toEqual({ owner_id: '{current_user_id}' });
  });

  it('refuses: unreadable and unknown alike 404; another object 400; a static folder 501', async () => {
    const { save } = await boot();
    const f = await save('alice', {});
    const unreadable = await svc.compose(OBJ, f.id, ctxOf('bob')).catch((e) => e);
    const unknown = await svc.compose(OBJ, 'nope', ctxOf('bob')).catch((e) => e);
    expect(unreadable).toBeInstanceOf(ListFolderRefusal);
    expect([unreadable.code, unreadable.status, unreadable.message.replace(f.id, 'X')]).toEqual([unknown.code, unknown.status, unknown.message.replace('nope', 'X')]);
    await expect(svc.compose('ff_fixture_lead', id('by_type'), ctxOf('alice'))).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    await expect(svc.compose(OBJ, id('picked'), ctxOf('alice'))).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });

  it('a declared folder the caller\'s access list does not reach answers 404 (sales_only for carol)', async () => {
    await boot();
    await expect(svc.compose(OBJ, id('sales_only'), ctxOf('carol'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.compose(OBJ, id('sales_only'), ctxOf('bob'))).resolves.toBeTruthy();
  });
});

describe('favourites (D10, FF-AC7)', () => {
  it('a declared favorite:true starts starred; unstarring is remembered per user and does not touch another', async () => {
    await boot();
    const starred = async (u: string) => (await svc.list(OBJ, ctxOf(u))).filter((n) => n.favorite).map((n) => n.id);
    expect(await starred('alice')).toEqual([id('by_type')]);
    await svc.setFavorite(OBJ, id('by_type'), false, ctxOf('alice'));
    expect(await starred('alice')).toEqual([]);
    expect(await starred('bob')).toEqual([id('by_type')]);
  });

  it('stars a folder for that user only, and the list is stored server-side under list.folder.favorites.<object>', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Star me' });
    await svc.setFavorite(OBJ, f.id, true, ctxOf('alice'));
    expect((await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === f.id)!.favorite).toBe(true);
    const rows = (await h.driver.find('sys_user_preference', {} as never)) as any[];
    expect(rows.map((r) => [r.user_id, r.key])).toEqual([['alice', `list.folder.favorites.${OBJ}`]]);
    await svc.setFavorite(OBJ, f.id, false, ctxOf('alice'));
    expect((await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === f.id)!.favorite).toBe(false);
  });

  it('refuses to star a folder the caller cannot read (404), and prunes a star whose folder became unreadable', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Private' });
    await expect(svc.setFavorite(OBJ, f.id, true, ctxOf('bob'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const g = await save('alice', { label: 'Shared then not' });
    const grant = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: g.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never)) as any;
    await svc.setFavorite(OBJ, g.id, true, ctxOf('bob'));
    await h.ql.delete('sys_list_folder_grant', { where: { id: grant.id }, context: ctxOf('alice') } as never);
    expect((await svc.list(OBJ, ctxOf('bob'))).find((n) => n.id === g.id)).toBeUndefined();
    await svc.setFavorite(OBJ, id('by_type_a'), true, ctxOf('bob'));
    const row = ((await h.driver.find('sys_user_preference', {} as never)) as any[]).find((r) => r.user_id === 'bob');
    expect(JSON.parse(row.value).ids).toEqual([id('by_type_a')]);
  });
});

describe('copy (D5)', () => {
  it('copies a declared folder into a private folder the copier owns, with no grants', async () => {
    await boot();
    const copy = await svc.copy(id('by_type_a'), undefined, ctxOf('bob'));
    const row = await h.row('sys_list_folder', copy.id);
    expect(row).toMatchObject({ owner_id: 'bob', object_name: OBJ, kind: 'dynamic' });
    expect(JSON.parse(row.filter)).toEqual({ type: 'a' });
    expect(row.parent ?? null).toBeNull();
    expect(await h.readableFolders('alice')).toEqual([]);
    expect(((await h.driver.find('sys_list_folder_grant', {} as never)) as any[]).length).toBe(0);
  });

  it('copies a user folder; the copy is private to the copier even when the original was shared', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Orig' });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never);
    const copy = await svc.copy(f.id, 'Mine now', ctxOf('bob'));
    expect(await h.readableFolders('alice')).toEqual([f.id]);
    expect((await h.row('sys_list_folder', copy.id)).owner_id).toBe('bob');
  });
});

describe('the owner\'s delete doors (D1, D7, FF-AC3, FF-AC5)', () => {
  it('the owner deletes a folder with its subtree, grants and shares; a share never deletes', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Parent' });
    const child = await save('alice', { label: 'Child', parent: f.id });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'position', principal: 'supervisor', access: 'edit' }, { context: ctxOf('alice') } as never);
    // dave holds edit, bob read: neither deletes.
    await expect(svc.deleteFolder(f.id, ctxOf('dave'))).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    await expect(svc.deleteFolder(f.id, ctxOf('bob'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await h.row('sys_list_folder', f.id)).toBeTruthy();
    await svc.deleteFolder(f.id, ctxOf('alice'));
    for (const id of [f.id, child.id]) expect(await h.row('sys_list_folder', id)).toBeUndefined();
    expect(await h.sharesOn(f.id)).toEqual([]);
    expect(((await h.driver.find('sys_list_folder_grant', {} as never)) as any[]).length).toBe(0);
  });

  it('refuses and names the blocking folder when someone else\'s folder sits in the subtree', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Parent' });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'bob', access: 'edit' }, { context: ctxOf('alice') } as never);
    await save('bob', { label: 'Bobs child', parent: f.id });
    await expect(svc.deleteFolder(f.id, ctxOf('alice'))).rejects.toThrow(/Bobs child/);
    expect(await h.row('sys_list_folder', f.id)).toBeTruthy();
  });

  it('a manage_list_folders holder deletes another user\'s folder; a declared folder is never deleted', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Alices' });
    await svc.deleteFolder(f.id, ctxOf('carol', { systemPermissions: ['manage_list_folders'] }));
    expect(await h.row('sys_list_folder', f.id)).toBeUndefined();
    await expect(svc.deleteFolder(id('by_type'), ctxOf('alice', { systemPermissions: ['manage_list_folders'] }))).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('the owner withdraws one grant: its shares go, the others stay; a non-owner cannot', async () => {
    const { save } = await boot();
    const f = await save('alice', { label: 'Shared' });
    const gTeam = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: ctxOf('alice') } as never)) as any;
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'position', principal: 'supervisor', access: 'read' }, { context: ctxOf('alice') } as never);
    expect(await h.sharesOn(f.id)).toEqual(['bob:read', 'dave:read']);
    await expect(svc.deleteGrant(f.id, gTeam.id, ctxOf('bob'))).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(svc.deleteGrant(f.id, gTeam.id, ctxOf('carol'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.deleteGrant(f.id, gTeam.id, ctxOf('dave'))).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await svc.deleteGrant(f.id, gTeam.id, ctxOf('alice'));
    expect(await h.sharesOn(f.id)).toEqual(['dave:read']);
    await expect(svc.deleteGrant(f.id, 'missing', ctxOf('alice'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
