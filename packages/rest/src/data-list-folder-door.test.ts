// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D2] The `folder=<id>` parameter of the two list doors
 * (`GET /data/:object`, `POST /data/:object/query`), over a real `SqlDriver`
 * (SQLite). The folder service is a stand-in for the plugin's (its own suite
 * pins what a folder composes to); this file pins what the DOOR does with the
 * answer: the server composes, the client cannot spell the composed condition,
 * the folder narrows and never widens, a folder the caller cannot read is the
 * answer of an id that does not exist, and a request with no `folder` is
 * exactly the request it was (FF-AC12).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { FolderMemberIds } from '@objectstack/spec/data';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'rest_folder_door_acct';
const FIXTURE = {
  name: OBJECT,
  label: 'Acct',
  fields: {
    name: { name: 'name', type: 'text' as const },
    type: { name: 'type', type: 'text' as const },
    region: { name: 'region', type: 'text' as const },
    owner_id: { name: 'owner_id', type: 'text' as const },
  },
};

/** [ADR-0159 D6, FF1c0] The static-folder member table, registered as the plugin's object is. */
const MEMBER_FIXTURE = {
  name: 'sys_list_folder_member',
  label: 'Member',
  fields: {
    folder: { name: 'folder', type: 'text' as const },
    object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const },
    owner_id: { name: 'owner_id', type: 'text' as const },
  },
};
const MEMBERS = [
  { id: 'm1', folder: 'picked', object_name: OBJECT, record_id: 'a1', owner_id: 'alice' },
  { id: 'm2', folder: 'picked', object_name: OBJECT, record_id: 'a2', owner_id: 'alice' },
  { id: 'm3', folder: 'picked', object_name: OBJECT, record_id: 'c1', owner_id: 'alice' },
  { id: 'm4', folder: 'other_picked', object_name: OBJECT, record_id: 'b1', owner_id: 'alice' },
];

const ROWS = [
  { id: 'a1', name: 'Acme', type: 'a', region: 'eu', owner_id: 'alice' },
  { id: 'a2', name: 'Apex', type: 'a', region: 'na', owner_id: 'bob' },
  { id: 'b1', name: 'Beta', type: 'b', region: 'eu', owner_id: 'alice' },
  { id: 'c1', name: 'Cora', type: 'c', region: 'na', owner_id: 'carol' },
];

const FOLDERS: Record<string, { object_name: string; kind: 'dynamic' | 'static'; condition?: unknown }> = {
  type_a: { object_name: OBJECT, kind: 'dynamic', condition: { type: 'a' } },
  eu: { object_name: OBJECT, kind: 'dynamic', condition: { region: 'eu' } },
  nested: { object_name: OBJECT, kind: 'dynamic', condition: { $and: [{ type: { $in: ['a', 'b'] } }, { $or: [{ region: 'eu' }, { name: 'Apex' }] }, { $not: { name: 'Beta' } }] } },
  mine: { object_name: OBJECT, kind: 'dynamic', condition: { owner_id: '{current_user_id}' } },
  elsewhere: { object_name: 'other_object', kind: 'dynamic', condition: { x: 1 } },
  picked: { object_name: OBJECT, kind: 'static' },
  other_picked: { object_name: OBJECT, kind: 'static' },
  nofield: { object_name: OBJECT, kind: 'dynamic', condition: { nope: 1 } },
};

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}
function makeRes() {
  const res: any = { write: () => true, end: () => {}, header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
  return res;
}

describe('[ADR-0159 D2] folder= on the list doors — sqlite', () => {
  let engine: ObjectQL;
  let driver: any;
  let user = 'alice';
  const compose = vi.fn();
  let service: any;
  let list: (query: Record<string, string>) => Promise<{ status: number; body: any }>;
  let post: (body: Record<string, unknown>, query?: Record<string, string>) => Promise<{ status: number; body: any }>;
  const finds: any[] = [];

  beforeAll(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(FIXTURE as any);
    engine.registry.registerObject(MEMBER_FIXTURE as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const r of ROWS) await engine.insert(OBJECT, r as any);
    for (const m of MEMBERS) await engine.insert('sys_list_folder_member', m as any);
    // A stand-in for the record-sharing read scope: bob reads only his own rows (RLS the folder cannot widen).
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object === OBJECT && ['find', 'count', 'findOne'].includes(ctx.operation) && ctx.context?.userId === 'bob') {
        ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, { owner_id: 'bob' }] } : { owner_id: 'bob' } };
      }
      await next();
    }, { object: '*' } as any);

    service = {
      compose: async (object: string, id: string, ctx: any) => {
        compose(object, id, ctx?.userId);
        const f = FOLDERS[id];
        const refusal = (code: string, status: number, message: string) => Object.assign(new Error(message), { code, status });
        if (!f || id === 'hidden') throw refusal('NOT_FOUND', 404, `The folder '${id}' was not found.`);
        if (f.object_name !== object) throw refusal('INVALID_REQUEST', 400, `The folder '${id}' lists '${f.object_name}', not '${object}'.`);
        // A static folder composes to the engine-internal membership leaf, built for the caller (the reader).
        if (f.kind === 'static') return { condition: { id: { $in: FolderMemberIds.of({ object, folder: id, reader: String(ctx?.userId) }) } }, folder: { id } };
        return { condition: f.condition, folder: { id } };
      },
    };
    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const realFind = protocol.findData.bind(protocol);
    (protocol as any).findData = async (req: any) => { finds.push(req); return realFind(req); };
    const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    // The by-name kernel service lookup (`kernelServiceProvider`, the constructor's last slot), set as the field the door reads.
    (rest as any).kernelServiceProvider = async (name: string) => (name === 'list-folders' ? service : undefined);
    (rest as any).resolveExecCtx = async () => ({ userId: user, positions: [], permissions: [] });
    rest.registerRoutes();
    const getRoute = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object');
    const postRoute = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
    list = async (q) => {
      const res = makeRes();
      await getRoute!.handler({ params: { object: OBJECT }, query: { $orderby: 'name', ...q }, headers: {} } as any, res);
      return { status: res._status ?? 200, body: res._json };
    };
    post = async (body, query = {}) => {
      const res = makeRes();
      await postRoute!.handler({ params: { object: OBJECT }, body: JSON.parse(JSON.stringify({ orderBy: [{ field: 'name', order: 'asc' }], ...body })), query, headers: {} } as any, res);
      return { status: res._status ?? 200, body: res._json };
    };
  });
  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  const names = (b: any) => (b?.records ?? []).map((r: any) => r.name);

  it('M29: both doors compose the folder as the caller, never as a system context', async () => {
    for (const who of ['alice', 'bob', 'carol']) {
      user = who;
      compose.mockClear();
      await list({ folder: 'type_a' });
      await post({}, { folder: 'type_a' });
      expect(compose.mock.calls.length).toBeGreaterThanOrEqual(2);
      for (const call of compose.mock.calls) expect(call[2]).toBe(who);
    }
    user = 'alice';
  });

  it('FF-AC1: the folder lists exactly the records its condition returns', async () => {
    user = 'alice';
    expect(names((await list({ folder: 'type_a' })).body)).toEqual(['Acme', 'Apex']);
    expect(names((await list({ folder: 'eu' })).body)).toEqual(['Acme', 'Beta']);
  });

  it('FF-AC11 (declared half): a nested condition returns what the query engine returns for it', async () => {
    user = 'alice';
    const viaFolder = names((await list({ folder: 'nested' })).body);
    const viaFilter = names((await post({ where: FOLDERS.nested!.condition })).body);
    expect(viaFolder).toEqual(viaFilter);
    expect(viaFolder).toEqual(['Acme', 'Apex']);
  });

  it('ANDs the folder with the request\'s own filter: it narrows, never widens', async () => {
    user = 'alice';
    expect(names((await list({ folder: 'type_a', region: 'eu' })).body)).toEqual(['Acme']);
    expect(names((await list({ folder: 'type_a', filter: JSON.stringify({ region: 'zz' }) })).body)).toEqual([]);
  });

  it('FF-AC4: a record the caller cannot read through the plain list is never listed by a folder', async () => {
    user = 'bob';
    expect(names((await list({})).body)).toEqual(['Apex']);
    expect(names((await list({ folder: 'type_a' })).body)).toEqual(['Apex']);
    expect(names((await list({ folder: 'eu' })).body)).toEqual([]);
  });

  it('resolves {current_user_id} for the READER, and the request-wide count agrees', async () => {
    user = 'alice';
    expect(names((await list({ folder: 'mine' })).body)).toEqual(['Acme', 'Beta']);
    user = 'carol';
    const r = await list({ folder: 'mine', count: 'true' });
    expect(names(r.body)).toEqual(['Cora']);
    expect(r.body.total ?? r.body.count).toBe(1);
  });

  it('refuses without reading: an unreadable or unknown folder is 404, another object 400', async () => {
    user = 'alice';
    for (const [folder, status, code] of [['hidden', 404, 'NOT_FOUND'], ['nope', 404, 'NOT_FOUND'], ['elsewhere', 400, 'INVALID_REQUEST']] as const) {
      const before = finds.length;
      const res = await list({ folder });
      expect(res.status, folder).toBe(status);
      expect(JSON.stringify(res.body), folder).toContain(code);
      expect(finds.length - before, `${folder}: the list was not read`).toBe(0);
    }
  });

  describe('a static folder (FF-AC9, FF-AC10): the membership leaf', () => {
    it('GET lists exactly the members, and the total agrees with the page (one statement for find and count)', async () => {
      user = 'alice';
      const r = await list({ folder: 'picked' });
      expect(r.status).toBe(200);
      expect(names(r.body)).toEqual(['Acme', 'Apex', 'Cora']);
      expect(r.body.total ?? r.body.count).toBe(3);
    });

    it('POST /query answers the same set', async () => {
      user = 'alice';
      const r = await post({}, { folder: 'picked' });
      expect(r.status).toBe(200);
      expect(names(r.body)).toEqual(['Acme', 'Apex', 'Cora']);
    });

    it('another folder lists its own members only', async () => {
      user = 'alice';
      const r = await list({ folder: 'other_picked' });
      expect(names(r.body)).toEqual(['Beta']);
    });

    it('narrows, never widens: bob\'s read scope (his own rows) still applies inside the folder', async () => {
      user = 'bob';
      const r = await list({ folder: 'picked' });
      expect(names(r.body)).toEqual(['Apex']);
      expect(r.body.total ?? r.body.count).toBe(1);
    });

    it('composes with the request\'s own filter', async () => {
      user = 'alice';
      const r = await list({ folder: 'picked', filter: JSON.stringify({ region: 'eu' }) });
      expect(names(r.body)).toEqual(['Acme']);
    });

    it('a client cannot spell the leaf: a copy in ?filter= is refused as a non-list comparand', async () => {
      user = 'alice';
      const forged = JSON.parse(JSON.stringify(FolderMemberIds.of({ object: OBJECT, folder: 'picked', reader: 'alice' })));
      const r = await list({ filter: JSON.stringify({ id: { $in: forged } }) });
      expect(r.status).toBe(400);
    });
  });

  it('a folder condition on a field the object lacks is refused by the same filter gate as a request filter', async () => {
    user = 'alice';
    const res = await list({ folder: 'nofield' });
    expect(res.status).toBe(400);
  });

  it('the door is the only producer: a client cannot send the composed condition in the query or the body', async () => {
    user = 'alice';
    const viaQuery = await list({ folderScope: JSON.stringify({ type: 'a' }) });
    expect(viaQuery.status).toBe(400); // an unknown field of the object, never an applied scope
    const viaBody = await post({ folderScope: { type: 'a' } });
    expect(names(viaBody.body).length === 4 || viaBody.status >= 400).toBe(true);
    expect(names(viaBody.body)).not.toEqual(['Acme', 'Apex']);
  });

  it('POST /data/:object/query takes folder as its query parameter, with the QueryAST body ANDed', async () => {
    user = 'alice';
    expect(names((await post({ where: { region: 'eu' } }, { folder: 'type_a' })).body)).toEqual(['Acme']);
  });

  it('FF-AC12: no folder parameter, no service call, and the request reaches findData exactly as sent', async () => {
    user = 'alice';
    compose.mockClear();
    const before = finds.length;
    const res = await list({ region: 'eu' });
    expect(names(res.body)).toEqual(['Acme', 'Beta']);
    expect(compose).not.toHaveBeenCalled();
    expect(finds[before].folderScope).toBeUndefined();
    expect(finds[before].query).toEqual({ $orderby: 'name', region: 'eu' });
  });

  it('501 when no folder service runs on this kernel', async () => {
    const saved = service;
    service = undefined;
    // the provider resolves the service per request
    const res = await list({ folder: 'type_a' });
    service = saved;
    expect(res.status).toBe(501);
  });
});
