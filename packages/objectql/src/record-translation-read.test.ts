// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D3] The read overlay: `find` / `findOne` serve the reader's locale
 * for a `translatable` field. AC-F1 (the locale ladder), AC-F2 (`$expand` and
 * the refused-reference name read), AC-F3 (the record title), AC-F6 (cost),
 * AC-F8 (`translations: 'all'`).
 */

import { describe, expect, it } from 'vitest';
import { SECURITY_SERVICE_SOURCE_SLOT } from './engine.js';
import { servedRecordTitle } from './record-title.js';
import { ALICE, BOB, STATUS, TASK, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

const names = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.id, r.name]));

describe('AC-F1: the locale ladder (ADR-0169 D3)', () => {
  it('serves uk to alice, en to bob, and the column where uk has no translation', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const uk = await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(names(uk)).toEqual({ s1: 'Не розпочато', s2: 'В роботі', s3: 'Done' });
    const en = await engine.find('lz_fixture_status', {}, { context: BOB });
    expect(names(en)).toEqual({ s1: 'To do', s2: 'In progress', s3: 'Done' });
  });

  it('reads the uk-UA translation for both uk and uk-UA, and the column for de-DE and fr', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    for (const locale of ['uk', 'uk-UA', 'uk-ua']) {
      const rows = await engine.find('lz_fixture_status', {}, { context: { userId: 'x', locale } });
      expect(names(rows).s1).toBe('Не розпочато');
    }
    for (const locale of ['de-DE', 'fr', undefined]) {
      const rows = await engine.find('lz_fixture_status', {}, { context: { userId: 'x', locale } });
      expect(names(rows).s1).toBe('To do');
    }
  });

  it('serves findOne in the reader\'s locale and a textarea field too', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const one = await engine.findOne('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    expect(one).toMatchObject({ name: 'Не розпочато', description: 'Ще не почато', code: 'todo' });
  });

  it('leaves a stack that declares no other locale on the column (the key is inert)', async () => {
    const { engine, ...stub } = await makeFixtureEngine({ defaultLocale: 'en', supportedLocales: ['en'] });
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(names(rows).s1).toBe('To do');
  });
});

describe('AC-F2: $expand and the refused-reference name read (ADR-0169 D3)', () => {
  it('serves status.name in the reader\'s locale under $expand', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const [uk] = await engine.find('lz_fixture_task', { expand: { status: {} } } as any, { context: ALICE });
    expect(uk.status).toMatchObject({ id: 's1', name: 'Не розпочато', code: 'todo' });
    const [en] = await engine.find('lz_fixture_task', { expand: { status: {} } } as any, { context: BOB });
    expect(en.status.name).toBe('To do');
  });

  it('serves the refused-reference name in the reader\'s locale', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    // The reader may read tasks but not statuses; the reference declares referenceNameVisible.
    engine.registry.unregisterObject?.('lz_fixture_task');
    engine.registry.registerObject({
      ...TASK,
      fields: { ...TASK.fields, status: { ...TASK.fields.status, referenceNameVisible: true } },
    } as any);
    const security = {
      getReadFilter: async () => undefined,
      canReadObject: async (o: string) => o !== 'lz_fixture_status',
      getReadableFields: async (o: string) => (o === 'lz_fixture_status' ? ['id', 'name', 'code'] : undefined),
    };
    (engine as unknown as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT] = () => security;
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (!ctx.context?.isSystem) {
        throw Object.assign(new Error('refused'), { name: 'PermissionDeniedError', code: 'PERMISSION_DENIED', status: 403 });
      }
      return next();
    }, { object: 'lz_fixture_status' });
    const [row] = await engine.find('lz_fixture_task', { expand: { status: {} } } as any, { context: ALICE });
    expect(row.status).toMatchObject({ id: 's1', name: 'Не розпочато', readRefused: true });
  });
});

describe('AC-F3: the record title (ADR-0169 D3, ADR-0079)', () => {
  it('titles a status row in the reader\'s locale', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const schema = { ...STATUS, nameField: 'name' };
    const uk = await engine.findOne('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    const en = await engine.findOne('lz_fixture_status', { where: { id: 's1' } }, { context: BOB });
    expect(servedRecordTitle(schema, uk)).toBe('Не розпочато');
    expect(servedRecordTitle(schema, en)).toBe('To do');
  });

  it('titles a task whose title formula reads record.status.name in the reader\'s locale', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    engine.registry.unregisterObject?.('lz_fixture_task');
    const task = {
      ...TASK,
      nameField: 'display_title',
      fields: {
        ...TASK.fields,
        display_title: {
          name: 'display_title', label: 'Title', type: 'formula' as const,
          expression: { dialect: 'cel', source: 'record.title + " · " + record.status.name' },
        },
      },
    };
    engine.registry.registerObject(task as any);
    const uk = await engine.findOne('lz_fixture_task', { where: { id: 't1' } }, { context: ALICE });
    expect(servedRecordTitle(task, uk)).toBe('Write ADR · Не розпочато');
    const en = await engine.findOne('lz_fixture_task', { where: { id: 't1' } }, { context: BOB });
    expect(servedRecordTitle(task, en)).toBe('Write ADR · To do');
  });
});

describe('AC-F6: cost (ADR-0169 D3)', () => {
  const storeReads = (reads: Array<{ object: string }>) => reads.filter((r) => r.object === 'sys_record_translation').length;

  it('issues no store query for an object without translatable fields', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.find('lz_fixture_task', {}, { context: ALICE });
    expect(storeReads(reads)).toBe(0);
  });

  it('issues no store query for a read that resolves to the base column', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    for (const locale of ['en', 'fr', undefined]) {
      await engine.find('lz_fixture_status', {}, { context: { userId: 'x', locale } });
    }
    expect(storeReads(reads)).toBe(0);
  });

  it('issues one store query per page of rows, whatever the row count', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(storeReads(reads)).toBe(1);
  });

  it('issues no store query when the projection omits every translatable field', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', { fields: ['id', 'code'] }, { context: ALICE });
    expect(storeReads(reads)).toBe(0);
    expect(Object.keys(rows[0]).sort()).toEqual(['code', 'id']);
  });

  it('cuts the record id back off a projection that named a translatable field without it', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', { fields: ['name'] }, { context: ALICE });
    expect(rows.map((r) => r.name).sort()).toEqual(['Done', 'В роботі', 'Не розпочато'].sort());
    expect(Object.keys(rows[0])).toEqual(['name']);
  });
});

describe('AC-F8: translations: all (ADR-0169 D3)', () => {
  it('returns $translations with the base entry equal to the column and every stored locale', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', { translations: 'all' } as any, { context: BOB });
    const s1 = rows.find((r) => r.id === 's1');
    expect(s1.name).toBe('To do');
    expect(s1.$translations).toEqual({
      name: { en: 'To do', 'uk-UA': 'Не розпочато' },
      description: { en: 'Not started', 'uk-UA': 'Ще не почато' },
    });
    const s3 = rows.find((r) => r.id === 's3');
    expect(s3.$translations.name).toEqual({ en: 'Done' });
  });

  it('carries no $translations on a default read', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(rows.every((r) => !('$translations' in r))).toBe(true);
    const one = await engine.findOne('lz_fixture_status', { where: { id: 's1' }, translations: 'all' } as any, { context: ALICE });
    expect(one!.name).toBe('Не розпочато');
    expect(one!.$translations.name['uk-UA']).toBe('Не розпочато');
  });
});

describe('F1: the overlay batches its store read (ADR-0169 D3)', () => {
  it('reads a large page in bounded record_id batches and serves every row', async () => {
    const { engine, reads, ...stub } = await makeFixtureEngine();
    const status = stub.storeFor('lz_fixture_status');
    const tr = stub.storeFor('sys_record_translation');
    for (let i = 0; i < 1200; i += 1) {
      status.set(`b${i}`, { id: `b${i}`, code: `c${i}`, name: `N${i}`, sort_order: i });
      tr.set(`t${i}`, { id: `t${i}`, object_name: 'lz_fixture_status', record_id: `b${i}`, field_name: 'name', locale: 'uk-UA', value: `У${i}` });
    }
    reads.length = 0;
    const rows = await engine.find('lz_fixture_status', { limit: 5000 }, { context: ALICE });
    expect(rows).toHaveLength(1200);
    expect(rows.every((r) => String(r.name).startsWith('У'))).toBe(true);
    const sizes = reads.filter((r) => r.object === 'sys_record_translation').map((r) => r.where.record_id.$in.length);
    expect(sizes.length).toBe(3);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(500);
  });
});

describe('F5: pre-write parent and reference reads read the base (ADR-0169 D3)', () => {
  it('a reference row read for a write check serves the column, not the caller\'s translation', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const row = await (engine as any).referenceRow('lz_fixture_status', 's1', ALICE, ['name']);
    expect(row.name).toBe('To do');
    // …while an ordinary read in the same context is served in her language.
    const served = await engine.find('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    expect(served[0].name).toBe('Не розпочато');
  });
});
