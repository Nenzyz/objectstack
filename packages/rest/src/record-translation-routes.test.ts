// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D3, O3] The data read routes over a real engine and a real SQLite
 * driver: `?translations=all` returns `$translations`, a default read serves the
 * reader's locale with no extra key, and every data read answers
 * `Vary: Accept-Language` because its body depends on the language.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const STATUS = 'lz_rest_status';
const SYS = { isSystem: true, userId: 'usr_system' };

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const headers: Record<string, string> = {};
  const res: any = {
    headers,
    write: () => true, end: () => {},
    header: (k: string, v: string) => { headers[k.toLowerCase()] = v; return res; },
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; return res; },
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

describe('[ADR-0169] data read routes: translations=all and Vary', () => {
  let engine: ObjectQL;
  let call: (path: string, params: Record<string, string>, query: Record<string, string>, locale?: string) => Promise<{ status: number; body: any; headers: Record<string, string> }>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
    await engine.init();
    engine.registerApp({
      id: 'com.objectstack.qa.record-translation-routes', name: 'Record translation routes', version: '1.0.0', type: 'plugin', scope: 'system',
      objects: [
        { name: STATUS, label: 'Status', nameField: 'name', sharingModel: 'public_read_write', fields: {
          name: { name: 'name', type: 'text', translatable: true },
          code: { name: 'code', type: 'text' },
        } },
        { name: 'sys_record_translation', label: 'Record Translation', managedBy: 'engine-owned', fields: {
          object_name: { name: 'object_name', type: 'text' }, record_id: { name: 'record_id', type: 'text' },
          field_name: { name: 'field_name', type: 'text' }, locale: { name: 'locale', type: 'text' }, value: { name: 'value', type: 'textarea' },
        } },
      ],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    engine.setRecordDataLocales({ defaultLocale: 'en', supportedLocales: ['en', 'uk-UA'] });
    await engine.insert(STATUS, { id: 's1', name: 'To do', code: 'todo' }, { context: SYS } as never);
    await engine.insert('sys_record_translation', { object_name: STATUS, record_id: 's1', field_name: 'name', locale: 'uk-UA', value: 'Не розпочато' }, { context: SYS } as never);

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    let locale: string | undefined;
    (rest as any).resolveExecCtx = async () => ({ isSystem: true, userId: 'usr_system', ...(locale ? { locale } : {}) });
    rest.registerRoutes();
    const routes = rest.getRoutes() as any[];
    call = async (path, params, query, loc) => {
      locale = loc;
      const route = routes.find((r) => r.method === 'GET' && r.path === path)!;
      const res = makeRes();
      await route.handler({ params, query, headers: loc ? { 'accept-language': loc } : {} } as any, res);
      return { status: res._status ?? 200, body: res._json, headers: res.headers };
    };
  });

  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  it('serves the reader\'s locale on a list and a record read, with Vary: Accept-Language', async () => {
    const list = await call('/api/v1/data/:object', { object: STATUS }, {}, 'uk-UA');
    expect(list.status).toBe(200);
    expect(list.body.records[0].name).toBe('Не розпочато');
    expect(list.body.records[0].$translations).toBeUndefined();
    expect(list.headers.vary).toMatch(/accept-language/i);
    const one = await call('/api/v1/data/:object/:id', { object: STATUS, id: 's1' }, {}, 'en');
    expect(one.body.record.name).toBe('To do');
    expect(one.headers.vary).toMatch(/accept-language/i);
  });

  it('?translations=all returns $translations on a list and a record read', async () => {
    const list = await call('/api/v1/data/:object', { object: STATUS }, { translations: 'all' }, 'en');
    expect(list.status).toBe(200);
    expect(list.body.records[0].$translations).toEqual({ name: { en: 'To do', 'uk-UA': 'Не розпочато' } });
    const one = await call('/api/v1/data/:object/:id', { object: STATUS, id: 's1' }, { translations: 'all' }, 'en');
    expect(one.status).toBe(200);
    expect(one.body.record.$translations.name['uk-UA']).toBe('Не розпочато');
  });

  it('refuses a translations value other than all, by name', async () => {
    const list = await call('/api/v1/data/:object', { object: STATUS }, { translations: 'some' }, 'en');
    expect(list.status).toBe(400);
    expect(JSON.stringify(list.body)).toMatch(/translations/);
    const one = await call('/api/v1/data/:object/:id', { object: STATUS, id: 's1' }, { translations: 'some' }, 'en');
    expect(one.status).toBe(400);
  });
});
