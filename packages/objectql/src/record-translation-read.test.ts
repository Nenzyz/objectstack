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
    const [uk] = await engine.find('lz_fixture_task', { expand: { status: {} } }, { context: ALICE });
    expect(uk.status).toMatchObject({ id: 's1', name: 'Не розпочато', code: 'todo' });
    const [en] = await engine.find('lz_fixture_task', { expand: { status: {} } }, { context: BOB });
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
    const [row] = await engine.find('lz_fixture_task', { expand: { status: {} } }, { context: ALICE });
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
