// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D2, D6; FF1c0 review N2/H1] ONE test path from the REST door
 * through the REAL `ListFolderService.compose` into the engine and SQLite, for
 * a static folder: the door composes the `FolderMemberIds` leaf as the caller,
 * and the leaf survives the engine's own token resolution when the request's
 * filter holds a `{current_user_id}` placeholder (the H1 brand strip). The
 * plugin's harness and service are imported by relative path: `rest` takes no
 * dependency on `plugin-sharing`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { bootFolderHarness, member, ORG, type FolderHarness } from '../../plugins/plugin-sharing/src/list-folder-testkit';
import { ListFolderService } from '../../plugins/plugin-sharing/src/list-folder-service';

const OBJ = 'ff_fixture_account';

function makeRes() {
  const res: any = { write: () => true, end: () => {}, header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
  return res;
}

describe('[ADR-0159 D6] static folder: REST door → real ListFolderService → engine → SQLite', () => {
  let h: FolderHarness;
  let svc: ListFolderService;
  let folderId: string;
  let user = 'alice';
  let list: (query: Record<string, string>) => Promise<{ status: number; body: any }>;
  let post: (body: Record<string, unknown>, query?: Record<string, string>) => Promise<{ status: number; body: any }>;

  beforeAll(async () => {
    h = await bootFolderHarness();
    svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
    h.enforce(svc);
    for (const [id, name, owner] of [['a1', 'Acme', 'alice'], ['a2', 'Apex', 'bob'], ['a3', 'Alto', 'alice'], ['a4', 'Aria', 'alice']] as const) {
      await h.raw(OBJ, { id, name, region: 'eu', type: 'a', owner_id: owner });
    }
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, kind: 'static', label: 'Picked' }, { context: member('alice') } as never)) as any;
    folderId = String(f.id);
    await svc.addMembers(folderId, ['a1', 'a2', 'a3'], member('alice'));

    const protocol = new ObjectStackProtocolImplementation(h.ql as any);
    const rest = new RestServer({ get() {}, post() {}, put() {}, delete() {}, patch() {}, use() {}, listen: async () => {}, close: async () => {} } as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).kernelServiceProvider = async (name: string) => (name === 'list-folders' ? svc : undefined);
    (rest as any).resolveExecCtx = async () => member(user);
    rest.registerRoutes();
    const getRoute = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object');
    const postRoute = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
    list = async (q) => { const res = makeRes(); await getRoute!.handler({ params: { object: OBJ }, query: { $orderby: 'name', ...q }, headers: {} } as any, res); return { status: res._status ?? 200, body: res._json }; };
    post = async (body, query = {}) => { const res = makeRes(); await postRoute!.handler({ params: { object: OBJ }, body: JSON.parse(JSON.stringify({ orderBy: [{ field: 'name', order: 'asc' }], ...body })), query, headers: {} } as any, res); return { status: res._status ?? 200, body: res._json }; };
  });
  afterAll(async () => { await h?.close(); });

  const names = (b: any) => (b?.records ?? []).map((r: any) => r.name);

  it('lists exactly the members through the real service', async () => {
    user = 'alice';
    const r = await list({ folder: folderId });
    expect(r.status).toBe(200);
    expect(names(r.body)).toEqual(['Acme', 'Alto', 'Apex']);
  });

  it('H1: composes with a {current_user_id} filter (GET ?filter= and POST /query where)', async () => {
    user = 'alice';
    const viaGet = await list({ folder: folderId, filter: JSON.stringify({ owner_id: '{current_user_id}' }) });
    expect(viaGet.status).toBe(200);
    expect(names(viaGet.body)).toEqual(['Acme', 'Alto']);
    const viaPost = await post({ where: { owner_id: '{current_user_id}' } }, { folder: folderId });
    expect(viaPost.status).toBe(200);
    expect(names(viaPost.body)).toEqual(['Acme', 'Alto']);
  });
});
