// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 Q1 and ADR-0131 on the FF1a surface: every folder object carries
 * the organization, and nothing of one organization's folders, grants,
 * overrides or favourites reaches another's.
 *
 * (The static-folder member lookup's own fence — the subquery on
 * `sys_list_folder_member` — belongs to the leaf, FF1c0; this file pins the
 * fence every FF1a read and write already stands behind.)
 */
import { describe, it, expect, afterEach } from 'vitest';
import { bootFolderHarness, member, ORG, OTHER_ORG, type FolderHarness } from './list-folder-testkit.js';
import { ListFolderService } from './list-folder-service.js';
import { declaredListFolderId } from '@objectstack/spec/ui';

let h: FolderHarness;
let svc: ListFolderService;
afterEach(async () => { if (h) await h.close(); });

const OBJ = 'ff_fixture_account';
const PKG = 'app.fixture';
const DECLARED = declaredListFolderId(PKG, OBJ, 'open');
const inOrg = (userId: string, org: string) => member(userId, { tenantId: org });

async function boot() {
  h = await bootFolderHarness();
  (h.ql as any).registry.registerItem('view', { name: OBJ, object: OBJ, listFolders: { open: { label: 'Open', filter: { type: 'a' } } } }, 'name', PKG);
  svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
}

describe('the organization fence on list folders (Q1, ADR-0131)', () => {
  it('a folder of one organization is not read by a caller of another, even one the owner named by id', async () => {
    await boot();
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'A-only', kind: 'dynamic', filter: { type: 'a' } }, { context: inOrg('alice', ORG) } as never)) as any;
    // A user of the other organization, granted by id: the share row is stamped with the folder's organization.
    await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'zed', access: 'read' }, { context: inOrg('alice', ORG) } as never);
    const other = await svc.list(OBJ, inOrg('zed', OTHER_ORG));
    expect(other.map((n) => n.label)).not.toContain('A-only');
    await expect(svc.get(f.id, inOrg('zed', OTHER_ORG))).resolves.toBeUndefined();
    await expect(svc.compose(OBJ, f.id, inOrg('zed', OTHER_ORG))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('the stamped rows carry the organization: folder, grant and the share the grant materialised', async () => {
    await boot();
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'Mine', kind: 'dynamic', filter: { type: 'a' } }, { context: inOrg('alice', ORG) } as never)) as any;
    const g = (await h.ql.insert('sys_list_folder_grant', { folder: f.id, principal_type: 'team', principal: 'team_sales', access: 'read' }, { context: inOrg('alice', ORG) } as never)) as any;
    expect((await h.row('sys_list_folder_grant', g.id)).organization_id).toBe(ORG);
    const shares = (await h.driver.find('sys_record_share', {} as never)) as any[];
    expect(shares.filter((s) => s.source === 'list_folder').every((s) => s.organization_id === ORG)).toBe(true);
    expect(shares.some((s) => s.source === 'list_folder')).toBe(true);
  });

  it('an override hides a declared folder for its own organization only', async () => {
    await boot();
    await h.raw('sys_list_folder_override', { id: 'o_a', organization_id: ORG, folder: DECLARED, hidden: true });
    expect((await svc.list(OBJ, inOrg('bob', ORG))).map((n) => n.id)).not.toContain(DECLARED);
    expect((await svc.list(OBJ, inOrg('zed', OTHER_ORG))).map((n) => n.id)).toContain(DECLARED);
    await expect(svc.compose(OBJ, DECLARED, inOrg('zed', OTHER_ORG))).resolves.toBeTruthy();
    await expect(svc.compose(OBJ, DECLARED, inOrg('bob', ORG))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a team principal of one organization reaches nobody of another (the grant expands inside its own organization)', async () => {
    await boot();
    await h.driver.create('sys_team_member', { id: 'tm_zed', organization_id: OTHER_ORG, team_id: 'team_sales', user_id: 'zed' } as never);
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'Team', kind: 'dynamic', filter: { type: 'a' } }, { context: inOrg('alice', ORG) } as never)) as any;
    await h.ql.insert('sys_list_folder_grant', { folder: f.id, principal_type: 'unit_and_subordinates', principal: 'bu_root', access: 'read' }, { context: inOrg('alice', ORG) } as never);
    const sharedWith = (await h.sharesOn(f.id)).map((s) => s.split(':')[0]);
    expect(sharedWith).not.toContain('zed');
    expect(await svc.list(OBJ, inOrg('zed', OTHER_ORG))).toEqual(expect.not.arrayContaining([expect.objectContaining({ id: f.id })]));
  });

  it('favourites are per user and never cross organizations', async () => {
    await boot();
    await svc.setFavorite(OBJ, DECLARED, true, inOrg('bob', ORG));
    const rows = (await h.driver.find('sys_user_preference', {} as never)) as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: 'bob', organization_id: ORG });
    const zed = await svc.list(OBJ, inOrg('zed', OTHER_ORG));
    expect(zed.find((n) => n.id === DECLARED)!.favorite).toBe(false);
  });
});
