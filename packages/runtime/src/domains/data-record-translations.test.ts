// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D3, O3] The runtime dispatcher's `/data` reads and `RestServer` answer
 * one way for the translated-data surface: `?translations=all` on a record read
 * returns `$translations` (never accepted and silently dropped), and both data
 * reads answer `Vary: Accept-Language`, because the body depends on the language.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { HttpDispatcher } from '../http-dispatcher.js';
import '@objectstack/metadata';
import { installDefaultOrganization } from '../default-organization.testkit.js';

const STATUS = 'lz_dispatch_status';
const SYS = { isSystem: true, userId: 'usr_system' };
const PREFIX = '/api/v1';

describe('[ADR-0169] dispatcher data reads: translations=all and Vary', () => {
  let engine: ObjectQL;
  let get: (path: string, query: Record<string, string>, locale?: string) => Promise<any>;
  let post: (path: string, body: unknown, locale?: string) => Promise<any>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
    await engine.init();
    engine.registerApp({
      id: 'com.objectstack.qa.dispatcher-translations', name: 'Dispatcher translations', version: '1.0.0', type: 'plugin', scope: 'system',
      objects: [
        { name: STATUS, label: 'Status', nameField: 'name', sharingModel: 'public_read_write', fields: {
          name: { name: 'name', type: 'text', translatable: true }, code: { name: 'code', type: 'text' },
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
    const metadata = { getObject: async (name: string) => engine.registry.getObject(name) };
    const services: Record<string, unknown> = { protocol, metadata };
    const svc = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: svc }, getService: svc, getServiceAsync: async (n: string) => svc(n) };
    const dispatcher = new HttpDispatcher(kernel);
    let locale: string | undefined;
    (dispatcher as any).timedResolveExecutionContext = async () => ({ isSystem: true, userId: 'usr_system', ...(locale ? { locale } : {}) });
    get = async (path, query, loc) => {
      locale = loc;
      const raw = new Request(`http://localhost${PREFIX}${path}`, { method: 'GET' });
      return (await dispatcher.dispatch('GET', path, undefined, query, { request: raw } as any, PREFIX)).response;
    };
    post = async (path, body, loc) => {
      locale = loc;
      const raw = new Request(`http://localhost${PREFIX}${path}`, { method: 'POST' });
      return (await dispatcher.dispatch('POST', path, body, {}, { request: raw } as any, PREFIX)).response;
    };
  });

  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  it('a record read with translations=all returns $translations, in the reader\'s locale', async () => {
    const res = await get(`/data/${STATUS}/s1`, { translations: 'all' }, 'uk-UA');
    expect(res.status).toBe(200);
    const record = res.body.data.record;
    expect(record.name).toBe('Не розпочато');
    expect(record.$translations.name).toEqual({ en: 'To do', 'uk-UA': 'Не розпочато' });
  });

  it('a record read without it carries no $translations', async () => {
    const res = await get(`/data/${STATUS}/s1`, {}, 'en');
    expect(res.body.data.record.$translations).toBeUndefined();
  });

  it('refuses any other value of translations by name (thrown, rendered by the host exit as 400)', async () => {
    await expect(get(`/data/${STATUS}/s1`, { translations: 'some' }, 'en')).rejects.toThrow(/translations.*only accepted value is 'all'/);
  });

  it('both data reads answer Vary: Accept-Language', async () => {
    const record = await get(`/data/${STATUS}/s1`, {}, 'en');
    expect(String(record.headers?.Vary ?? record.headers?.vary)).toMatch(/Accept-Language/i);
    const list = await post(`/data/${STATUS}/query`, {}, 'en');
    expect(list.status).toBe(200);
    expect(String(list.headers?.Vary ?? list.headers?.vary)).toMatch(/Accept-Language/i);
  });
});
