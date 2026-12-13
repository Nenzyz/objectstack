// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An ARRAY filter rule on a related record's field (`owner.region = 'NA'`)
 * cannot nest, so the list door lowers its one-level dotted relation path to
 * the nested relation form. With the REAL security layer (SQLite), the lowered
 * condition answers exactly what the hand-written nested form answers: the
 * rows, the field-permission refusal (403, never an empty 200), and the
 * related object's row scope. The dotted OBJECT spelling stays refused.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'rest_nested_perm_ledger';
const OWNER = 'rest_nested_perm_owner';
/** [#33626] A note on a ledger row: two relationships from the owner. */
const NOTE = 'rest_nested_perm_note';

const SYS_CTX = { isSystem: true, userId: 'usr_system' };

const MEMBER_SET = PermissionSetSchema.parse({
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  // The field the caller may not read, on the RELATED object.
  fields: { [`${OWNER}.secret`]: { readable: false, editable: false } },
  // The related object's row scope: the caller sees owners outside region HIDDEN only.
  rowLevelSecurity: [{ name: 'owner_scope', object: OWNER, operation: 'all', using: "record.region != 'HIDDEN'" }],
});

const MEMBER_CTX = { userId: 'usr_member', positions: [], permissions: [MEMBER_SET.name], posture: 'MEMBER' };

const OWNERS = [
  { id: 'u1', region: 'NA', secret: 's1' },
  { id: 'u2', region: 'EU', secret: 's2' },
  { id: 'u3', region: 'HIDDEN', secret: 's3' },
];
const ROWS = [
  { id: 'd1', title: 'a', owner: 'u1' },
  { id: 'd2', title: 'b', owner: 'u2' },
  { id: 'd3', title: 'c', owner: 'u1' },
  { id: 'd4', title: 'd', owner: 'u3' },
];
const NOTES = [{ id: 'n1', ledger: 'd1' }, { id: 'n2', ledger: 'd2' }, { id: 'n4', ledger: 'd4' }];

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

const idsOf = (rows: any): string[] => (Array.isArray(rows) ? rows : rows?.records ?? []).map((r: any) => r.id).sort();
const envelopeOf = (e: any) => ({ code: e?.code, status: e?.statusCode ?? e?.status });

describe('[#20802] the nested-relation form reads the related object as the caller — the real security layer', () => {
  let engine: ObjectQL;
  let query: (where: FilterCondition, object?: string) => Promise<{ status: number; body: any }>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
      true,
    );
    await engine.init();
    engine.registerApp({
      id: 'com.objectstack.qa.nested-relation-permission-20802',
      name: 'Nested relation permission',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [
        {
          name: OWNER,
          label: 'Owner',
          sharingModel: 'public_read_write',
          fields: {
            region: { name: 'region', type: 'text' },
            secret: { name: 'secret', type: 'text' },
          },
        },
        {
          name: OBJECT,
          label: 'Ledger',
          sharingModel: 'public_read_write',
          fields: {
            title: { name: 'title', type: 'text' },
            owner: { name: 'owner', type: 'lookup', reference: OWNER },
          },
        },
        {
          name: NOTE,
          label: 'Note',
          sharingModel: 'public_read_write',
          fields: { ledger: { name: 'ledger', type: 'lookup', reference: OBJECT } },
        },
      ],
    } as never);
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      metadata: {
        // The catalog reads a set by name (ADR-0150 D3): served from the same list.
        get: async (type: string, name: string) =>
          (type === 'permission' ? [MEMBER_SET].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
        list: async () => [MEMBER_SET],
      },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

    await engine.insert(OWNER, OWNERS.map((r) => ({ ...r })), { context: SYS_CTX } as never);
    await engine.insert(OBJECT, ROWS.map((r) => ({ ...r })), { context: SYS_CTX } as never);
    await engine.insert(NOTE, NOTES.map((r) => ({ ...r })), { context: SYS_CTX } as never);

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => MEMBER_CTX;
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
    expect(route).toBeDefined();
    query = async (where, object = OBJECT) => {
      const res = makeRes();
      await route!.handler({ params: { object }, body: JSON.parse(JSON.stringify({ where })), query: {}, headers: {} } as any, res);
      return { status: res._status ?? 200, body: res._json };
    };
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('rule array on a readable related field returns the rows the nested form returns', async () => {
    const arr = await query([['owner.region', '=', 'NA']] as never);
    expect(arr.status, JSON.stringify(arr.body)).toBe(200);
    expect(idsOf(arr.body)).toEqual(['d1', 'd3']);
    const inArr = await query([['owner.region', 'in', ['NA', 'EU']]] as never);
    expect(idsOf(inArr.body)).toEqual(['d1', 'd2', 'd3']);
    const nested = await query({ owner: { region: 'NA' } });
    expect(idsOf(nested.body)).toEqual(idsOf(arr.body));
  });

  it('composes with an own-column rule', async () => {
    const res = await query(['and', ['owner.region', '=', 'NA'], ['title', '=', 'c']] as never);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res.body)).toEqual(['d3']);
  });

  it('a related field the caller cannot read is refused 403 through the array rule — never an empty result', async () => {
    const res = await query([['owner.secret', '=', 's1']] as never);
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(JSON.stringify(res.body)).toContain('PERMISSION_DENIED');
  });

  it('the related object\'s row scope applies through the array rule', async () => {
    const res = await query([['owner.region', '=', 'HIDDEN']] as never);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res.body)).toEqual([]);
  });

  it('the dotted OBJECT spelling is still refused', async () => {
    const res = await query({ 'owner.region': 'NA' } as never);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('INVALID_FIELD');
  });
});
