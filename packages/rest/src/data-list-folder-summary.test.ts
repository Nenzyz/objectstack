// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D9 Cut 3] An aggregation condition ("accounts with no leads") is a
 * `summary` field the package declares and a folder filters on. The cut holds
 * only if a `summary` is a STORED roll-up column the list filter treats like
 * any column, whichever driver evaluates it, and only while the roll-up stays
 * right. This is the premise's own test: through the list door, on
 * `ff_fixture_account.lead_count`. If it fails, the cut's premise fails and the
 * ADR is reopened, not worked around.
 *
 * It covers what the ADR names: a child that moves from one parent to another
 * (both recompute), a child's delete, bulk and predicate writes, and a summary
 * with its own `summaryOperations.filter` ("qualified leads").
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ACCOUNT = 'ff_fixture_account';
const LEAD = 'ff_fixture_lead';

const FOLDERS: Record<string, unknown> = {
  no_leads: { lead_count: 0 },
  has_leads: { lead_count: { $gt: 0 } },
  no_qualified: { qualified_lead_count: 0 },
};

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}
function makeRes() {
  const res: any = { write: () => true, end: () => {}, header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
  return res;
}

describe('[ADR-0159 Cut 3] a folder filters on a summary field through the list door — sqlite', () => {
  let engine: ObjectQL;
  let folder: (id: string) => Promise<string[]>;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 } as any;
    engine.registry.registerObject({
      name: ACCOUNT,
      fields: {
        name: { type: 'text' },
        lead_count: { type: 'summary', summaryOperations: { object: LEAD, field: 'id', function: 'count' } },
        qualified_lead_count: { type: 'summary', summaryOperations: { object: LEAD, field: 'id', function: 'count', filter: { qualified: true } } },
      },
    } as any);
    engine.registry.registerObject({
      name: LEAD,
      fields: { name: { type: 'text' }, qualified: { type: 'boolean' }, account: { type: 'master_detail', reference: ACCOUNT } },
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const id of ['acme', 'beta', 'cora']) await engine.insert(ACCOUNT, { id, name: id } as any);

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).kernelServiceProvider = async (n: string) => (n === 'list-folders' ? { compose: async (_o: string, id: string) => ({ condition: FOLDERS[id] }) } : undefined);
    (rest as any).resolveExecCtx = async () => ({ userId: 'u1', positions: [], permissions: [] });
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object')!;
    folder = async (id) => {
      const res = makeRes();
      await route.handler({ params: { object: ACCOUNT }, query: { folder: id, $orderby: 'name' }, headers: {} } as any, res);
      expect(res._status ?? 200, JSON.stringify(res._json)).toBe(200);
      return (res._json.records ?? []).map((r: any) => r.id);
    };
  });
  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  it('lists the accounts with no leads, and a lead added moves the account out with no folder action', async () => {
    expect(await folder('no_leads')).toEqual(['acme', 'beta', 'cora']);
    await engine.insert(LEAD, { id: 'l1', name: 'l1', account: 'acme', qualified: false } as any);
    expect(await folder('no_leads')).toEqual(['beta', 'cora']);
    expect(await folder('has_leads')).toEqual(['acme']);
  });

  it('a child that moves to another parent recomputes both', async () => {
    await engine.update(LEAD, { account: 'beta' } as any, { where: { id: 'l1' } } as any);
    expect(await folder('no_leads')).toEqual(['acme', 'cora']);
    expect(await folder('has_leads')).toEqual(['beta']);
  });

  it('a child\'s delete returns the parent to the folder', async () => {
    await engine.delete(LEAD, { where: { id: 'l1' } } as any);
    expect(await folder('no_leads')).toEqual(['acme', 'beta', 'cora']);
  });

  it('bulk and predicate writes recompute: a bulk insert, a predicate re-parent, a predicate delete', async () => {
    for (const id of ['b1', 'b2', 'b3']) await engine.insert(LEAD, { id, name: id, account: 'acme', qualified: id !== 'b3' } as any);
    expect(await folder('has_leads')).toEqual(['acme']);
    await engine.update(LEAD, { account: 'cora' } as any, { where: { account: 'acme', qualified: true }, multi: true } as any);
    expect(await folder('has_leads')).toEqual(['acme', 'cora']);
    await engine.delete(LEAD, { where: { account: 'cora' }, multi: true } as any);
    expect(await folder('has_leads')).toEqual(['acme']);
  });

  it('a summary with its own filter expresses "leads where qualified": only qualified leads count', async () => {
    // acme holds b3 only (unqualified): has a lead, has no qualified lead.
    expect(await folder('has_leads')).toEqual(['acme']);
    expect(await folder('no_qualified')).toEqual(['acme', 'beta', 'cora']);
    await engine.update(LEAD, { qualified: true } as any, { where: { id: 'b3' } } as any);
    expect(await folder('no_qualified')).toEqual(['beta', 'cora']);
  });
});
