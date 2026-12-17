// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D5] AC-S1 and AC-S2: a seed gives a translatable field as a locale
 * map; the base entry fills the column, the others fill translations; under
 * `mode: 'ignore'` a replay inserts the missing translations and never
 * overwrites one. Real `ObjectQL` engine and the real `SeedLoaderService`.
 */

import { describe, expect, it, vi } from 'vitest';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { ALICE, makeFixtureEngine } from './__fixtures__/record-translation.testkit.js';

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() });
const metadataOf = (engine: any) => ({
  getObject: async (name: string) => engine.registry.getObject(name),
  listObjects: async () => [],
} as any);

const CONFIG = { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'ignore', batchSize: 1000, transaction: false } as any;

const loadSeed = async (engine: any, seeds: any[], opts: Record<string, unknown> = {}) =>
  new SeedLoaderService(engine, metadataOf(engine), logger() as any, opts as any)
    .load({ seeds, config: opts.landedKeys ? { ...CONFIG, organizationId: 'org_a' } : CONFIG } as any);

const mapSeed = (mode: string = 'ignore', over: Record<string, unknown> = {}) => ({
  object: 'lz_fixture_status', externalId: 'code', mode, env: ['prod', 'dev', 'test'],
  records: [
    { code: 'todo', name: { en: 'To do', 'uk-UA': 'Не розпочато', 'de-DE': 'Zu erledigen' }, sort_order: 1, ...over },
    { code: 'done', name: { en: 'Done', 'uk-UA': 'Виконано' }, sort_order: 2 },
  ],
});

const translations = (stub: any) => Array.from(stub.storeFor('sys_record_translation').values()) as any[];
const rowOf = (stub: any, code: string) =>
  Array.from(stub.storeFor('lz_fixture_status').values()).find((r: any) => r.code === code) as any;

describe('AC-S1: a locale map seeds one row, the base column and the translations (ADR-0169 D5)', () => {
  it('loads one row with the en column and two translations', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const result = await loadSeed(engine, [mapSeed()]);
    expect(result.success).toBe(true);
    const todo = rowOf(stub, 'todo');
    expect(todo.name).toBe('To do');
    const mine = translations(stub).filter((t) => t.record_id === todo.id && t.field_name === 'name');
    expect(mine.map((t) => [t.locale, t.value]).sort()).toEqual([['de-DE', 'Zu erledigen'], ['uk-UA', 'Не розпочато']]);
    expect(Array.from(stub.storeFor('lz_fixture_status').values())).toHaveLength(2);
  });

  it('serves each reader their language afterwards', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    await loadSeed(engine, [mapSeed()]);
    const rows = await engine.find('lz_fixture_status', { where: { code: 'todo' } }, { context: ALICE });
    expect(rows[0].name).toBe('Не розпочато');
  });

  it('still boots the same object seeded as three locale-scoped datasets of strings', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const scoped = (locale: string, name: string) => ({
      object: 'lz_fixture_status', externalId: 'code', mode: 'ignore', env: ['prod', 'dev', 'test'], locale: [locale],
      records: [{ code: 'todo', name }],
    });
    const result = await loadSeed(engine, [scoped('en', 'To do'), scoped('uk-UA', 'Не розпочато'), scoped('de-DE', 'Zu erledigen')]);
    expect(result.success).toBe(true);
    // The loader reads `config.locale`; with `en` only the en dataset applies and the row is the column as before.
    const withLocale = await new SeedLoaderService(engine, metadataOf(engine), logger() as any)
      .load({ seeds: [scoped('en', 'To do')], config: { ...CONFIG, locale: 'en' } } as any);
    expect(withLocale.success).toBe(true);
    expect(rowOf(stub, 'todo').name).toBeTruthy();
    expect(translations(stub)).toHaveLength(0);
  });

  it('refuses a map on a field that is not translatable, by name', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const seed = mapSeed('ignore');
    (seed.records[0] as any).code = { en: 'todo', 'uk-UA': 'zrobyty' };
    const result = await loadSeed(engine, [seed]);
    expect(JSON.stringify(result.errors ?? result)).toContain('code');
    expect(rowOf(stub, 'todo')).toBeUndefined();
  });

  it('refuses a locale outside i18n.supportedLocales and a map without the base entry, by name', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const seed = {
      object: 'lz_fixture_status', externalId: 'code', mode: 'ignore', env: ['prod', 'dev', 'test'],
      records: [
        { code: 'a', name: { en: 'A', fr: 'A fr' } },
        { code: 'b', name: { 'uk-UA': 'B' } },
      ],
    };
    const result = await loadSeed(engine, [seed]);
    const text = JSON.stringify(result.errors ?? result);
    expect(text).toContain('fr');
    expect(text).toMatch(/base|en/);
    expect(rowOf(stub, 'a')).toBeUndefined();
    expect(rowOf(stub, 'b')).toBeUndefined();
  });
});

describe('AC-S2: replays fill missing translations, never overwrite (ADR-0169 D5)', () => {
  it('ignore: a second boot adds the missing translations and keeps one a user edited', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    // Boot 1: the package carried only the uk name of `todo`.
    await loadSeed(engine, [{
      object: 'lz_fixture_status', externalId: 'code', mode: 'ignore', env: ['prod', 'dev', 'test'],
      records: [{ code: 'todo', name: { en: 'To do', 'uk-UA': 'Не розпочато' }, sort_order: 1 }],
    }], { landedKeys: 'honour' });
    // A user edits the uk translation.
    await engine.update('lz_fixture_status', { id: rowOf(stub, 'todo').id, name: 'Не почато' }, { context: ALICE });
    // Boot 2: the package gained de-DE and a different uk text.
    const second = await loadSeed(engine, [mapSeed('ignore', { name: { en: 'To do (changed)', 'uk-UA': 'Нове', 'de-DE': 'Zu erledigen' } })], { landedKeys: 'honour' });
    expect(second.success).toBe(true);
    const todo = rowOf(stub, 'todo');
    expect(todo.name).toBe('To do'); // the column is untouched under ignore
    const mine = translations(stub).filter((t) => t.record_id === todo.id && t.field_name === 'name');
    const byLocale = Object.fromEntries(mine.map((t) => [t.locale, t.value]));
    expect(byLocale['uk-UA']).toBe('Не почато'); // the edit survives
    expect(byLocale['de-DE']).toBe('Zu erledigen'); // the missing one is filled
    expect(mine).toHaveLength(2);
  });

  it('does not insert a row a person deleted, nor its translations', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    engine.registry.registerObject({
      name: 'sys_seed_landed_key', label: 'Landed', managedBy: 'engine-owned',
      fields: {
        id: { name: 'id', type: 'text', primaryKey: true }, organization_id: { name: 'organization_id', type: 'text' },
        object_name: { name: 'object_name', type: 'text' }, seed_key: { name: 'seed_key', type: 'textarea' },
      },
    } as any);
    await loadSeed(engine, [mapSeed()], { landedKeys: 'honour' });
    const todo = rowOf(stub, 'todo');
    await engine.delete('lz_fixture_status', { where: { id: todo.id }, context: { isSystem: true } } as any);
    expect(translations(stub).filter((t) => t.record_id === todo.id)).toHaveLength(0);
    await loadSeed(engine, [mapSeed()], { landedKeys: 'honour' });
    expect(rowOf(stub, 'todo')).toBeUndefined();
    expect(translations(stub).filter((t) => t.record_id === todo.id)).toHaveLength(0);
  });

  it('upsert re-asserts each given translation and never deletes one the seed does not give', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    await loadSeed(engine, [mapSeed('upsert')]);
    const todo = rowOf(stub, 'todo');
    await loadSeed(engine, [mapSeed('upsert', { name: { en: 'To do', 'uk-UA': 'Не розпочато (v2)' } })]);
    const mine = translations(stub).filter((t) => t.record_id === todo.id && t.field_name === 'name');
    const byLocale = Object.fromEntries(mine.map((t) => [t.locale, t.value]));
    expect(byLocale['uk-UA']).toBe('Не розпочато (v2)');
    expect(byLocale['de-DE']).toBe('Zu erledigen'); // not given, not deleted
  });
});
