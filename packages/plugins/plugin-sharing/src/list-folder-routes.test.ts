// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D2, D10, FF-AC10: the list-folder doors answer the status and code a
 * client reads. The request-to-caller composition is stubbed (it is
 * `resolveRequestExecutionContext`'s own, pinned beside the shareable-objects
 * door); everything under it is the real service over the fixture engine.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

vi.mock('./shareable-objects-routes.js', async (orig) => {
  const actual = await orig<typeof import('./shareable-objects-routes.js')>();
  return { ...actual, resolveCaller: vi.fn() };
});

import { resolveCaller } from './shareable-objects-routes.js';
import { registerListFolderRoutes } from './list-folder-routes.js';
import { ListFolderService } from './list-folder-service.js';
import { bootFolderHarness, member, ORG, type FolderHarness } from './list-folder-testkit.js';
import { declaredListFolderId } from '@objectstack/spec/ui';

let h: FolderHarness;
afterEach(async () => { if (h) await h.close(); });

const PKG = 'app.fixture';
const OBJ = 'ff_fixture_account';

type Handler = (req: any, res: any) => Promise<void>;
let routes: Record<string, Handler>;
let svc: ListFolderService | undefined;

beforeEach(async () => {
  h = await bootFolderHarness();
  (h.ql as any).registry.registerItem('view', { name: OBJ, object: OBJ, listFolders: { open: { label: 'Open', filter: { type: 'a' } } } }, 'name', PKG);
  svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
  routes = {};
  const server: any = {
    get: (p: string, fn: Handler) => { routes[`GET ${p}`] = fn; },
    post: (p: string, fn: Handler) => { routes[`POST ${p}`] = fn; },
    delete: (p: string, fn: Handler) => { routes[`DELETE ${p}`] = fn; },
  };
  registerListFolderRoutes(server, { getEngine: () => h.ql, getAuth: () => undefined, tenancy: undefined, getService: () => svc });
});

const as = (userId: string | null) => (resolveCaller as any).mockResolvedValue(userId ? member(userId) : undefined);

function call(key: string, req: Record<string, unknown> = {}) {
  const res: any = { _status: 200, status(c: number) { this._status = c; return this; }, json(b: any) { this._body = b; return this; }, setHeader() {}, header() { return this; } };
  return routes[key]!({ query: {}, params: {}, body: {}, headers: {}, method: key.split(' ')[0], ...req }, res).then(() => res);
}

const ID = declaredListFolderId(PKG, OBJ, 'open');

describe('GET /api/v1/list-folders', () => {
  it('answers the caller\'s tree: declared and stored, with access and actions', async () => {
    as('alice');
    await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'Mine', kind: 'dynamic', filter: { type: 'b' } }, { context: member('alice') } as never);
    const res = await call('GET /api/v1/list-folders', { query: { object: OBJ } });
    expect(res._status).toBe(200);
    const folders = (res._body.data ?? res._body).folders;
    expect(folders.map((f: any) => f.label)).toEqual(['Mine', 'Open']);
    as('bob');
    const bob = await call('GET /api/v1/list-folders', { query: { object: OBJ } });
    expect(((bob._body.data ?? bob._body).folders).map((f: any) => f.label)).toEqual(['Open']);
  });

  it('refuses: anonymous 401, no object 400, an unknown query parameter 400, no service 501', async () => {
    as(null);
    expect((await call('GET /api/v1/list-folders', { query: { object: OBJ } }))._status).toBe(401);
    as('alice');
    expect((await call('GET /api/v1/list-folders'))._status).toBe(400);
    expect((await call('GET /api/v1/list-folders', { query: { object: OBJ, nope: '1' } }))._status).toBe(400);
    svc = undefined;
    expect((await call('GET /api/v1/list-folders', { query: { object: OBJ } }))._status).toBe(501);
  });
});

describe('favourites and copy', () => {
  it('stars and unstars through POST, per user; an unreadable folder is 404', async () => {
    as('alice');
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'Mine', kind: 'dynamic', filter: { type: 'b' } }, { context: member('alice') } as never)) as any;
    expect((await call('POST /api/v1/list-folders/:id/favorite', { params: { id: f.id }, body: { starred: true } }))._status).toBe(200);
    const listed = await call('GET /api/v1/list-folders', { query: { object: OBJ } });
    expect(((listed._body.data ?? listed._body).folders).find((x: any) => x.id === f.id).favorite).toBe(true);
    expect((await call('POST /api/v1/list-folders/:id/favorite', { params: { id: f.id }, body: { starred: 'yes' } }))._status).toBe(400);
    as('bob');
    expect((await call('POST /api/v1/list-folders/:id/favorite', { params: { id: f.id }, body: { starred: true } }))._status).toBe(404);
  });

  it('copies a declared folder into a private folder (201); the copy is the copier\'s alone', async () => {
    as('bob');
    const res = await call('POST /api/v1/list-folders/:id/copy', { params: { id: ID }, body: { label: 'My open' } });
    expect(res._status).toBe(201);
    const copy = res._body.data ?? res._body;
    expect(await h.readableFolders('bob')).toEqual([copy.id]);
    expect(await h.readableFolders('alice')).toEqual([]);
    expect((await call('POST /api/v1/list-folders/:id/copy', { params: { id: ID }, body: { label: '  ' } }))._status).toBe(400);
  });
});

describe('the owner\'s delete doors', () => {
  it('DELETE /list-folders/:id: the owner 200; a grantee 403; an unreadable folder 404; a declared folder 403', async () => {
    as('alice');
    const f = (await h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, label: 'Mine', kind: 'dynamic', filter: { type: 'b' } }, { context: member('alice') } as never)) as any;
    const g = (await h.ql.insert('sys_list_folder_grant', { organization_id: ORG, folder: f.id, principal_type: 'user', principal: 'bob', access: 'edit' }, { context: member('alice') } as never)) as any;
    as('bob');
    expect((await call('DELETE /api/v1/list-folders/:id', { params: { id: f.id } }))._status).toBe(403);
    as('carol');
    expect((await call('DELETE /api/v1/list-folders/:id', { params: { id: f.id } }))._status).toBe(404);
    expect((await call('DELETE /api/v1/list-folders/:id', { params: { id: ID } }))._status).toBe(403);
    as('bob');
    expect((await call('DELETE /api/v1/list-folders/:id/grants/:grantId', { params: { id: f.id, grantId: g.id } }))._status).toBe(403);
    as('alice');
    expect((await call('DELETE /api/v1/list-folders/:id/grants/:grantId', { params: { id: f.id, grantId: g.id } }))._status).toBe(200);
    expect(await h.readableFolders('bob')).toEqual([]);
    expect((await call('DELETE /api/v1/list-folders/:id', { params: { id: f.id } }))._status).toBe(200);
    expect(await h.row('sys_list_folder', f.id)).toBeUndefined();
  });
});

describe('F6: the door\'s own gates', () => {
  it('M5: a resolved context with no userId is anonymous, on every verb (401)', async () => {
    (resolveCaller as any).mockResolvedValue({ tenantId: ORG, positions: [], permissions: [] });
    expect((await call('GET /api/v1/list-folders', { query: { object: OBJ } }))._status).toBe(401);
    expect((await call('POST /api/v1/list-folders/:id/favorite', { params: { id: ID }, body: { starred: true } }))._status).toBe(401);
    expect((await call('POST /api/v1/list-folders/:id/copy', { params: { id: ID }, body: {} }))._status).toBe(401);
    expect((await call('DELETE /api/v1/list-folders/:id', { params: { id: ID } }))._status).toBe(401);
    expect((await call('DELETE /api/v1/list-folders/:id/grants/:grantId', { params: { id: ID, grantId: 'g' } }))._status).toBe(401);
  });

  it('M32: a caller who cannot read the object gets the object\'s refusal, not its declared folders', async () => {
    as('bob');
    const refusal = Object.assign(new Error('PERMISSION_DENIED: no read on the object'), { code: 'PERMISSION_DENIED' });
    const listSpy = vi.spyOn(svc!, 'list');
    const server: any = { get: (p: string, fn: Handler) => { routes[`GET ${p}`] = fn; }, post() {}, delete() {} };
    registerListFolderRoutes(server, { getEngine: () => ({ count: async () => { throw refusal; } }) as any, getAuth: () => undefined, tenancy: undefined, getService: () => svc });
    const res = await call('GET /api/v1/list-folders', { query: { object: OBJ } });
    expect(res._status).toBe(403);
    expect(listSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(res._body)).not.toContain('Open');
  });
});
