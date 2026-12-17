// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D6] AC-S3 over a real engine and a real SQLite driver: filter,
 * search, count and sort on a translatable field as a reader in a translated
 * locale and as one in the base locale.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const STATUS = 'lz_sort_status';
const SYS = { isSystem: true, userId: 'usr_system' };
const ALICE = { ...SYS, locale: 'uk-UA' };
const BOB = { ...SYS, locale: 'en' };

describe('[ADR-0169 D6] translatable field: filter, search, count and sort on SQLite', () => {
  let engine: ObjectQL;
  const codes = (rows: any[]) => rows.map((r) => r.code);

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
    await engine.init();
    engine.registerApp({
      id: 'com.objectstack.qa.record-translation-sort', name: 'Record translation sort', version: '1.0.0', type: 'plugin', scope: 'system',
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
    for (const [id, code, name, uk] of [
      ['s1', 'apple', 'Apple', 'Яблуко'], ['s2', 'banana', 'Banana', 'Банан'], ['s3', 'cherry', 'Cherry', 'Вишня'], ['s4', 'date', 'Date', null],
    ] as const) {
      await engine.insert(STATUS, { id, code, name }, { context: SYS } as never);
      if (uk) await engine.insert('sys_record_translation', { object_name: STATUS, record_id: id, field_name: 'name', locale: 'uk-UA', value: uk }, { context: SYS } as never);
    }
  });

  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  it('$contains and $search find a row by its uk value and by its en value', async () => {
    expect(codes(await engine.find(STATUS, { where: { name: { $contains: 'Бан' } } }, { context: ALICE }))).toEqual(['banana']);
    expect(codes(await engine.find(STATUS, { where: { name: { $contains: 'Banan' } } }, { context: ALICE }))).toEqual(['banana']);
    expect(codes(await engine.find(STATUS, { search: 'Виш' } as any, { context: ALICE }))).toEqual(['cherry']);
    expect(codes(await engine.find(STATUS, { search: 'Cherr' } as any, { context: ALICE }))).toEqual(['cherry']);
    expect(codes(await engine.find(STATUS, { where: { name: { $contains: 'Бан' } } }, { context: BOB }))).toEqual([]);
  });

  it('$ne excludes by either value and count equals the list', async () => {
    const where = { name: { $ne: 'Банан' } };
    const list = await engine.find(STATUS, { where }, { context: ALICE });
    expect(codes(list).sort()).toEqual(['apple', 'cherry', 'date']);
    expect(await engine.count(STATUS, { where } as any, { context: ALICE } as any)).toBe(list.length);
    expect(codes(await engine.find(STATUS, { where: { name: { $ne: 'Banana' } } }, { context: ALICE })).sort()).toEqual(['apple', 'cherry', 'date']);
  });

  it('sorts the translated reader by the served value and the base reader by the column', async () => {
    const asc = [{ field: 'name', order: 'asc' }] as any;
    const uk = await engine.find(STATUS, { orderBy: asc }, { context: ALICE });
    expect(codes(uk).filter((c) => c !== 'date')).toEqual(['banana', 'cherry', 'apple']); // Банан, Вишня, Яблуко
    expect(uk.map((r: any) => r.name).filter((n: string) => n !== 'Date')).toEqual(['Банан', 'Вишня', 'Яблуко']);
    const en = await engine.find(STATUS, { orderBy: asc }, { context: BOB });
    expect(codes(en)).toEqual(['apple', 'banana', 'cherry', 'date']);
  });
});
