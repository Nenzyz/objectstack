// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 FF1a over REST on the real showcase composition (FF-AC10): list
 * folders as three different users — the real permission sets, the real
 * sharing middleware, the real routes — over a derived showcase configuration
 * that declares one folder set on `showcase_account`.
 *
 *  - `[save]` alice saves a dynamic folder through `/data/sys_list_folder`;
 *    bob and carol read none of it, by id (404) or in a list (FF-AC2)
 *  - `[share]` alice grants her team `read`: bob reads the folder, cannot
 *    rename or delete it (FF-AC3); carol, outside the team, still reads none
 *  - `[door]` `GET /data/showcase_account?folder=<id>` lists exactly the
 *    records the folder's filter returns for bob, and answers carol 404 (FF-AC1,
 *    FF-AC4); a folder of another object is 400
 *  - `[declared]` the declared set is served to every member by
 *    `GET /list-folders?object=`, listed through `folder=pkg:…`, and a
 *    non-admin has no action on it but copy (FF-AC8)
 *  - `[fls]` a folder whose filter names a field the reader cannot read is refused
 *    403 by the existing predicate guard, never applied: no membership oracle (D2 step 5)
 *  - `[favorite]` a star is per user (FF-AC7)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { catalogPermissionSet } from './catalog-permission-set.js';

const OBJ = 'showcase_account';
const SYS = { isSystem: true } as const;
const ALICE = 'ff.alice@verify.test';
const BOB = 'ff.bob@verify.test';
const CAROL = 'ff.carol@verify.test';
const DAVE = 'ff.dave.fls@verify.test';
const FLS_SET = 'list_folder_scratch_fls_read_deny';
const DENIED = 'annual_revenue';

const recordOf = (b: any) => b?.record ?? b?.data ?? b;
const rowsOf = (b: any) => b?.records ?? b?.data ?? (Array.isArray(b) ? b : []);
const errorCodeOf = (b: any) => b?.error?.code ?? b?.code;

const config: any = {
  ...(showcaseStack as any),
  views: [
    ...((showcaseStack as any).views ?? []),
    {
      name: OBJ,
      object: OBJ,
      listFolders: {
        retail: { label: { en: 'Retail', uk: 'Роздріб', ru: 'Розница' }, kind: 'dynamic', filter: { industry: 'retail' }, favorite: true },
        not_retail: { label: 'Not retail', kind: 'dynamic', filter: { $not: { industry: 'retail' } } },
      },
    },
  ],
};

describe('list folders over REST (ADR-0159 FF1a): three users, real stack', () => {
  let stack: VerifyStack;
  let ql: any;
  let aliceTok: string;
  let bobTok: string;
  let carolTok: string;
  let daveTok: string;
  let adminTok: string;
  let folderId: string;
  const names: string[] = [];

  const userIdOf = async (email: string) => String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id);

  beforeAll(async () => {
    stack = await bootShowcase({}, config);
    aliceTok = await stack.signUp(ALICE);
    bobTok = await stack.signUp(BOB);
    carolTok = await stack.signUp(CAROL);
    adminTok = await stack.signIn();
    daveTok = await stack.signUp(DAVE);
    ql = await stack.kernel.getServiceAsync('objectql');
    const team = await ql.insert('sys_team', { name: 'ff-team' }, { context: SYS });
    for (const email of [ALICE, BOB]) {
      await ql.insert('sys_team_member', { team_id: team.id, user_id: await userIdOf(email) }, { context: SYS });
    }
    (globalThis as any).__ffTeam = team.id;
    // DAVE is the field-security persona: a scratch set hides showcase_account.annual_revenue from him.
    const authored = await stack.apiAs(adminTok, 'PUT', `/meta/permission/${FLS_SET}`, {
      name: FLS_SET, label: 'Scratch: FLS read deny on showcase_account.annual_revenue (list folders)',
      description: 'Test-authored: a field the folder persona cannot read.', objects: {},
      fields: { [`${OBJ}.${DENIED}`]: { readable: false, editable: false } },
    });
    expect(authored.status, 'scratch set authored through the metadata door').toBeLessThan(300);
    expect(await catalogPermissionSet(ql, FLS_SET)).toBeTruthy();
    await ql.insert('sys_user_permission_set', { user_id: await userIdOf(DAVE), permission_set: FLS_SET }, { context: SYS });
    for (const [name, industry] of [['Rita Retail', 'retail'], ['Rob Retail', 'retail'], ['Tom Tech', 'technology']] as const) {
      await ql.insert(OBJ, { name, industry }, { context: SYS });
      names.push(name);
    }
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('[save] alice saves a dynamic folder; bob and carol read none of it', async () => {
    const r = await stack.apiAs(aliceTok, 'POST', '/data/sys_list_folder', { object_name: OBJ, label: 'My retail', kind: 'dynamic', filter: { industry: 'retail' } });
    expect(r.status, await r.clone().text()).toBe(201);
    folderId = String(recordOf(await r.json()).id);
    expect(recordOf(await (await stack.apiAs(aliceTok, 'GET', `/data/sys_list_folder/${folderId}`)).json()).owner_id).toBe(await userIdOf(ALICE));
    for (const tok of [bobTok, carolTok]) {
      expect((await stack.apiAs(tok, 'GET', `/data/sys_list_folder/${folderId}`)).status).toBe(404);
      const list = await stack.apiAs(tok, 'GET', '/data/sys_list_folder');
      expect(rowsOf(await list.json())).toEqual([]);
    }
  });

  it('[share] a team grant gives bob the folder to use, not to rename or delete; carol still reads none', async () => {
    const g = await stack.apiAs(aliceTok, 'POST', '/data/sys_list_folder_grant', { folder: folderId, principal_type: 'team', principal: (globalThis as any).__ffTeam, access: 'read' });
    expect(g.status, await g.clone().text()).toBe(201);
    expect((await stack.apiAs(bobTok, 'GET', `/data/sys_list_folder/${folderId}`)).status).toBe(200);
    const rename = await stack.apiAs(bobTok, 'PATCH', `/data/sys_list_folder/${folderId}`, { label: 'hijacked' });
    expect(rename.status).toBeGreaterThanOrEqual(400);
    const del = await stack.apiAs(bobTok, 'DELETE', `/data/sys_list_folder/${folderId}`);
    expect(del.status).toBeGreaterThanOrEqual(400);
    expect((await ql.findOne('sys_list_folder', { where: { id: folderId }, context: SYS }))?.label).toBe('My retail');
    expect((await stack.apiAs(carolTok, 'GET', `/data/sys_list_folder/${folderId}`)).status).toBe(404);
    // a member who is not the owner cannot read the grant list
    const grants = await stack.apiAs(bobTok, 'GET', '/data/sys_list_folder_grant');
    expect(rowsOf(await grants.json())).toEqual([]);
  });

  it('[door] folder=<id> lists the folder\'s records for bob, 404 for carol, 400 for another object', async () => {
    const r = await stack.apiAs(bobTok, 'GET', `/data/${OBJ}?folder=${encodeURIComponent(folderId)}`);
    expect(r.status, await r.clone().text()).toBe(200);
    const listed = rowsOf(await r.json()).map((x: any) => x.name);
    expect(listed).toEqual(expect.arrayContaining(['Rita Retail', 'Rob Retail']));
    expect(listed).not.toContain('Tom Tech');
    const carol = await stack.apiAs(carolTok, 'GET', `/data/${OBJ}?folder=${encodeURIComponent(folderId)}`);
    expect(carol.status).toBe(404);
    expect(errorCodeOf(await carol.json())).toBe('NOT_FOUND');
    const other = await stack.apiAs(bobTok, 'GET', `/data/showcase_project?folder=${encodeURIComponent(folderId)}`);
    expect(other.status).toBe(400);
    const plain = await stack.apiAs(bobTok, 'GET', `/data/${OBJ}`);
    expect(rowsOf(await plain.json()).length).toBeGreaterThanOrEqual(3);
  });

  it('[declared] every member sees the declared set; it lists through folder=pkg:…; the only action is copy', async () => {
    const r = await stack.apiAs(carolTok, 'GET', `/list-folders?object=${OBJ}`);
    expect(r.status, await r.clone().text()).toBe(200);
    const folders = (await r.json())?.data?.folders ?? [];
    const retail = folders.find((f: any) => f.label === 'Retail');
    expect(retail, JSON.stringify(folders)).toBeTruthy();
    expect(retail.declared).toBe(true);
    expect(retail.actions).toEqual(['copy']);
    expect(retail.favorite).toBe(true);
    expect(folders.map((f: any) => f.label)).toContain('Not retail');
    const listed = await stack.apiAs(carolTok, 'GET', `/data/${OBJ}?folder=${encodeURIComponent(retail.id)}`);
    expect(listed.status, await listed.clone().text()).toBe(200);
    const declaredNames = rowsOf(await listed.json()).map((x: any) => x.name);
    expect(declaredNames).toEqual(expect.arrayContaining(['Rita Retail', 'Rob Retail']));
    expect(declaredNames).not.toContain('Tom Tech');
  });

  it('[delete] bob (a grantee) cannot delete the folder; alice deletes it through her door, and bob loses it', async () => {
    const asBob = await stack.apiAs(bobTok, 'DELETE', `/list-folders/${folderId}`);
    expect(asBob.status).toBe(403);
    const asCarol = await stack.apiAs(carolTok, 'DELETE', `/list-folders/${folderId}`);
    expect(asCarol.status).toBe(404);
    const asAlice = await stack.apiAs(aliceTok, 'DELETE', `/list-folders/${folderId}`);
    expect(asAlice.status, await asAlice.clone().text()).toBe(200);
    expect((await stack.apiAs(bobTok, 'GET', `/data/sys_list_folder/${folderId}`)).status).toBe(404);
    expect(await ql.find('sys_record_share', { where: { object_name: 'sys_list_folder', record_id: folderId }, context: SYS })).toEqual([]);
  });

  it('[fls] a folder filtering on a field the reader cannot read is refused by the predicate guard, never applied', async () => {
    const saved = await stack.apiAs(daveTok, 'POST', '/data/sys_list_folder', { object_name: OBJ, label: 'Big revenue', kind: 'dynamic', filter: { [DENIED]: { $gt: 0 } } });
    expect(saved.status, 'a save does not judge field security: ' + await saved.clone().text()).toBe(201);
    const id = String(recordOf(await saved.json()).id);
    const q = await stack.apiAs(daveTok, 'GET', `/data/${OBJ}?folder=${encodeURIComponent(id)}`);
    expect(q.status, await q.clone().text()).toBe(403);
    expect(errorCodeOf(await q.json())).toBe('PERMISSION_DENIED');
    // The same folder shared to a reader who CAN read the field narrows normally.
    const grant = await stack.apiAs(daveTok, 'POST', '/data/sys_list_folder_grant', { folder: id, principal_type: 'user', principal: await userIdOf(ALICE), access: 'read' });
    expect(grant.status, await grant.clone().text()).toBe(201);
    const ok = await stack.apiAs(aliceTok, 'GET', `/data/${OBJ}?folder=${encodeURIComponent(id)}`);
    expect(ok.status, await ok.clone().text()).toBe(200);
  });

  it('[favorite] unstarring a declared default is per user', async () => {
    const tree = async (tok: string) => ((await (await stack.apiAs(tok, 'GET', `/list-folders?object=${OBJ}`)).json())?.data?.folders ?? []);
    const retail = (await tree(bobTok)).find((f: any) => f.label === 'Retail');
    const un = await stack.apiAs(bobTok, 'POST', `/list-folders/${encodeURIComponent(retail.id)}/favorite`, { starred: false });
    expect(un.status, await un.clone().text()).toBe(200);
    expect((await tree(bobTok)).find((f: any) => f.id === retail.id).favorite).toBe(false);
    expect((await tree(carolTok)).find((f: any) => f.id === retail.id).favorite).toBe(true);
  });
});
