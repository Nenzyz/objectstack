// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 FF1a review fixes (F1, F2, F5, F6, F10): the organization fence on
 * the delete doors, the parent judged as the caller, the grant's organization
 * pinned to its folder, and the survivors of the mutation run pinned.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { bootFolderHarness, member, ORG, OTHER_ORG, type FolderHarness } from './list-folder-testkit.js';
import { ListFolderService } from './list-folder-service.js';
import { declaredListFolderId } from '@objectstack/spec/ui';

let h: FolderHarness;
let svc: ListFolderService;
afterEach(async () => { vi.restoreAllMocks(); if (h) await h.close(); });

const OBJ = 'ff_fixture_account';
const PKG = 'app.fixture';
const DECLARED = declaredListFolderId(PKG, OBJ, 'open');
const ctxOf = (userId: string, extra: Record<string, unknown> = {}) => member(userId, extra);
const ADMIN = ['manage_list_folders'];

async function boot() {
  h = await bootFolderHarness();
  (h.ql as any).registry.registerItem('view', { name: OBJ, object: OBJ, listFolders: { open: { label: 'Open', filter: { type: 'a' } } } }, 'name', PKG);
  svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
  const save = (userId: string, data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, kind: 'dynamic', filter: { type: 'a' }, label: 'F', ...data }, { context: ctxOf(userId, extra) } as never) as Promise<any>;
  return { save };
}

describe('F1: the delete doors stay inside the caller\'s organization and attribute the actor', () => {
  it('an administrator of org A deleting an org B folder or grant gets 404 and the rows remain', async () => {
    await boot();
    await h.raw('sys_list_folder', { id: 'f_b', organization_id: OTHER_ORG, owner_id: 'zed', object_name: OBJ, label: 'B', kind: 'dynamic', filter: '{"type":"a"}' });
    await h.raw('sys_list_folder_grant', { id: 'g_b', organization_id: OTHER_ORG, folder: 'f_b', owner_id: 'zed', principal_type: 'user', principal: 'yan', access: 'read' });
    const admin = ctxOf('admin_a', { systemPermissions: ADMIN });
    await expect(svc.deleteFolder('f_b', admin)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(svc.deleteGrant('f_b', 'g_b', admin)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(await h.row('sys_list_folder', 'f_b')).toBeTruthy();
    expect(await h.row('sys_list_folder_grant', 'g_b')).toBeTruthy();
  });

  it('an administrator still deletes a folder and a grant of their own organization', async () => {
    const { save } = await boot();
    const f = await save('alice');
    const g = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never)) as any;
    const admin = ctxOf('admin_a', { systemPermissions: ADMIN });
    await svc.deleteGrant(f.id, g.id, admin);
    await svc.deleteFolder(f.id, admin);
    expect(await h.row('sys_list_folder', f.id)).toBeUndefined();
  });

  it('the delete carries the actor and the organization on the write context (owner and administrator)', async () => {
    const { save } = await boot();
    const spy = vi.spyOn(h.ql as any, 'delete');
    const own = await save('alice');
    await svc.deleteFolder(own.id, ctxOf('alice'));
    const other = await save('bob');
    await svc.deleteFolder(other.id, ctxOf('admin_a', { systemPermissions: ADMIN }));
    const g = await save('carol');
    const grant = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: g.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('carol') } as never)) as any;
    await svc.deleteGrant(g.id, grant.id, ctxOf('carol'));
    const folderDeletes = spy.mock.calls.filter((c) => c[0] === 'sys_list_folder' && (c[1] as any)?.where?.id).map((c) => (c[1] as any).context);
    const grantDeletes = spy.mock.calls.filter((c) => c[0] === 'sys_list_folder_grant' && (c[1] as any)?.where?.id).map((c) => (c[1] as any).context);
    expect(folderDeletes[0]).toMatchObject({ isSystem: true, attributedUserId: 'alice', tenantId: ORG });
    expect(folderDeletes[1]).toMatchObject({ isSystem: true, attributedUserId: 'admin_a', tenantId: ORG });
    expect(grantDeletes.at(-1)).toMatchObject({ isSystem: true, attributedUserId: 'carol', tenantId: ORG });
  });

  it('the cascade (subtree and grants) is deleted inside the folder\'s organization', async () => {
    const { save } = await boot();
    const f = await save('alice');
    await save('alice', { parent: f.id });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never);
    const spy = vi.spyOn(h.ql as any, 'delete');
    await svc.deleteFolder(f.id, ctxOf('alice'));
    const cascade = spy.mock.calls.filter((c) => (c[0] === 'sys_list_folder' || c[0] === 'sys_list_folder_grant') && (c[1] as any)?.context?.isSystem && !(c[1] as any)?.context?.attributedUserId);
    expect(cascade.length).toBeGreaterThan(0);
    for (const c of cascade) expect((c[1] as any).context.tenantId).toBe(ORG);
  });
});

describe('F2: a parent is judged as the caller', () => {
  const NOT_FOUND = /parent folder '.*' does not exist/;

  it('a parent of another organization, an unreadable same-organization parent and a read-only grantee\'s parent are refused like a parent that does not exist', async () => {
    const { save } = await boot();
    await h.raw('sys_list_folder', { id: 'f_foreign', organization_id: OTHER_ORG, owner_id: 'zed', object_name: OBJ, label: 'B', kind: 'dynamic', filter: '{"type":"a"}' });
    const alices = await save('alice', { label: 'Alices' });
    const shared = await save('alice', { label: 'Shared read' });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: shared.id, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('alice') } as never);

    const missing = await save('bob', { parent: 'nope' }).catch((e) => e);
    expect(String(missing.message)).toMatch(NOT_FOUND);
    for (const parent of ['f_foreign', alices.id, shared.id]) {
      const err = await save('bob', { parent }).catch((e) => e);
      expect(err.code).toBe('VALIDATION_FAILED');
      expect(String(err.message).replace(parent, 'nope')).toBe(String(missing.message));
    }
    // and by an update that moves an existing folder
    const mine = await save('bob', { label: 'Mine' });
    for (const parent of ['f_foreign', alices.id, shared.id]) {
      await expect(h.ql.update('sys_list_folder', { parent }, { where: { id: mine.id }, context: ctxOf('bob') } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('an edit grantee and the owner may nest under a folder', async () => {
    const { save } = await boot();
    const shared = await save('alice', { label: 'Shared edit' });
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: shared.id, principal_type: 'user', principal: 'bob', access: 'edit' }, { context: ctxOf('alice') } as never);
    await expect(save('bob', { parent: shared.id })).resolves.toBeTruthy();
    await expect(save('alice', { parent: shared.id })).resolves.toBeTruthy();
  });
});

describe('F5: a grant\'s organization is its folder\'s', () => {
  it('is pinned to the folder\'s organization; a different one is refused', async () => {
    const { save } = await boot();
    const f = await save('alice');
    await expect(
      h.ql.insert('sys_list_folder_grant', { organization_id: OTHER_ORG, folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: ctxOf('alice') } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const ok = (await h.ql.insert('sys_list_folder_grant', { folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: ctxOf('alice') } as never)) as any;
    expect((await h.row('sys_list_folder_grant', ok.id)).organization_id).toBe(ORG);
  });
});

describe('F10: nits', () => {
  it('the favourites read is fenced to the caller\'s organization', async () => {
    await boot();
    await h.raw('sys_user_preference', { id: 'p_b', organization_id: OTHER_ORG, user_id: 'bob', key: 'list.folder.favorites.' + OBJ, value: JSON.stringify({ ids: ['x'], unstarred: [] }) });
    await svc.setFavorite(OBJ, DECLARED, true, ctxOf('bob'));
    const rows = ((await h.driver.find('sys_user_preference', {} as never)) as any[]).filter((r) => r.user_id === 'bob');
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows.find((r) => r.organization_id === OTHER_ORG).value).ids).toEqual(['x']);
  });

  it('a folder with more children than one page is deleted with every child', async () => {
    const { save } = await boot();
    const f = await save('alice');
    for (let i = 0; i < 7; i++) await h.raw('sys_list_folder', { id: `c${i}`, owner_id: 'alice', parent: f.id, object_name: OBJ, label: `c${i}`, kind: 'dynamic', filter: '{"type":"a"}' });
    (svc as any).pageSize = 3;
    await svc.deleteFolder(f.id, ctxOf('alice'));
    for (let i = 0; i < 7; i++) expect(await h.row('sys_list_folder', `c${i}`)).toBeUndefined();
  });
});

describe('F4: declared folders are validated against their object at load (ADR-0159 D4)', () => {
  it('a declared folder with an unknown field or a dotted related path is logged by name and omitted; valid ones are served', async () => {
    h = await bootFolderHarness();
    (h.ql as any).registry.registerItem(
      'view',
      {
        name: OBJ,
        object: OBJ,
        listFolders: {
          good: { label: 'Good', filter: { type: 'a' } },
          bad_field: { label: 'Bad field', filter: { nope: 1 } },
          bad_nested: { label: 'Bad nested', filter: { $and: [{ type: 'a' }, { missing: 'x' }] } },
          kid: { label: 'Kid', parent: 'bad_field', filter: { type: 'b' } },
          picked: { label: 'Picked', kind: 'static' },
        },
      },
      'name',
      PKG,
    );
    (h.ql as any).registry.registerItem('view', { name: 'ff_fixture_lead', object: 'ff_fixture_lead', listFolders: { dotted: { label: 'Dotted', filter: { 'account.type': 'a' } } } }, 'name', 'app.other');
    const warn = vi.fn();
    svc = new ListFolderService({ engine: h.ql as never, expander: h.rules, logger: { warn } as never });
    h.enforce(svc);
    const labels = (await svc.list(OBJ, ctxOf('bob'))).map((n) => n.label).sort();
    expect(labels).toEqual(['Good', 'Kid', 'Picked']); // an orphaned child falls to the top level, as for any unreadable parent
    expect((await svc.list('ff_fixture_lead', ctxOf('bob'))).map((n) => n.label)).toEqual([]);
    const named = warn.mock.calls.map((c) => String(c[0]) + JSON.stringify(c[1]));
    expect(named.some((m) => m.includes(declaredListFolderId(PKG, OBJ, 'bad_field')) && m.includes('nope'))).toBe(true);
    expect(named.some((m) => m.includes(declaredListFolderId(PKG, OBJ, 'bad_nested')))).toBe(true);
    expect(named.some((m) => m.includes(declaredListFolderId('app.other', 'ff_fixture_lead', 'dotted')))).toBe(true);
    // reported once per folder, however many reads
    const before = warn.mock.calls.length;
    await svc.list(OBJ, ctxOf('bob'));
    expect(warn.mock.calls.length).toBe(before);
    // and the door answers an invalid declared folder as one that does not exist
    await expect(svc.compose(OBJ, declaredListFolderId(PKG, OBJ, 'bad_field'), ctxOf('bob'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('F6: the mutation survivors, pinned', () => {
  it('M7: only a manage_list_folders holder hides or relabels a declared folder', async () => {
    await boot();
    const row = { folder: DECLARED, hidden: true, organization_id: ORG };
    await expect(h.ql.insert('sys_list_folder_override', row, { context: ctxOf('bob') } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(h.ql.insert('sys_list_folder_override', { ...row, hidden: false, label_override: 'X' }, { context: ctxOf('bob', { systemPermissions: ['other'] }) } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const ok = (await h.ql.insert('sys_list_folder_override', row, { context: ctxOf('admin_a', { systemPermissions: ADMIN }) } as never)) as any;
    await expect(h.ql.update('sys_list_folder_override', { label_override: 'Y' }, { where: { id: ok.id }, context: ctxOf('bob') } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(h.ql.delete('sys_list_folder_override', { where: { id: ok.id }, context: ctxOf('bob') } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await h.row('sys_list_folder_override', ok.id)).toBeTruthy();
  });

  it('M10: repointing a grant to another principal revokes the old principal\'s share', async () => {
    const { save } = await boot();
    const f = await save('alice');
    const g = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: ctxOf('alice') } as never)) as any;
    expect(await h.sharesOn(f.id)).toEqual(['bob:read']);
    await h.ql.update('sys_list_folder_grant', { principal: 'team_ops' }, { where: { id: g.id }, context: ctxOf('alice') } as never);
    expect(await h.sharesOn(f.id)).toEqual(['carol:read']);
    expect(await h.readableFolders('bob')).toEqual([]);
    expect(await h.readableFolders('carol')).toEqual([f.id]);
    // and the boot backfill converges to the same set
    await h.grants.reconcileAll();
    expect(await h.sharesOn(f.id)).toEqual(['carol:read']);
  });

  it('M25: a stored grant on a declared folder is refused', async () => {
    await boot();
    await expect(
      h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: DECLARED, principal_type: 'user', principal: 'bob', access: 'read' }, { context: ctxOf('admin_a', { systemPermissions: ADMIN }) } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ code: 'declared_folder' })] });
  });
});
