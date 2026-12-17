// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D4] The write half: the writer's locale picks the target. AC-F4
 * (column vs translation vs both, `$translations`), AC-F9 (the engine's own
 * pre-write reads read the base, so a served translation is never written back
 * into the column).
 */

import { describe, expect, it } from 'vitest';
import { ALICE, BOB, SYSTEM, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

const store = (stub: any) => Array.from(stub.storeFor('sys_record_translation').values()) as any[];
const tr = (stub: any, rid: string, field: string, locale: string) =>
  store(stub).find((t) => t.record_id === rid && t.field_name === field && t.locale === locale)?.value;
const column = (stub: any, rid: string) => stub.storeFor('lz_fixture_status').get(rid);

describe('AC-F4: the writer\'s locale picks the target (ADR-0169 D4)', () => {
  it('alice (uk) updating name writes the uk translation and leaves the column', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const out: any = await engine.update('lz_fixture_status', { id: 's1', name: 'Не почато' }, { context: ALICE });
    expect(column(stub, 's1').name).toBe('To do');
    expect(tr(stub, 's1', 'name', 'uk-UA')).toBe('Не почато');
    expect(out!.name).toBe('Не почато');
  });

  it('bob (en) updating name writes the column and leaves the translations', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.update('lz_fixture_status', { id: 's1', name: 'Open' }, { context: BOB });
    expect(column(stub, 's1').name).toBe('Open');
    expect(tr(stub, 's1', 'name', 'uk-UA')).toBe('Не розпочато');
  });

  it('alice updating a row whose column is empty writes both', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    stub.storeFor('lz_fixture_status').get('s3')!.description = null;
    await engine.update('lz_fixture_status', { id: 's3', description: 'Завершено' }, { context: ALICE });
    expect(column(stub, 's3').description).toBe('Завершено');
    expect(tr(stub, 's3', 'description', 'uk-UA')).toBe('Завершено');
  });

  it('alice inserting a row writes the column and the uk translation', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const row = await engine.insert('lz_fixture_status', { code: 'new', name: 'Нове' }, { context: ALICE });
    expect(column(stub, row.id).name).toBe('Нове');
    expect(tr(stub, row.id, 'name', 'uk-UA')).toBe('Нове');
    expect(row.name).toBe('Нове');
  });

  it('bob inserting a row writes the column only', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    const row = await engine.insert('lz_fixture_status', { code: 'new', name: 'New' }, { context: BOB });
    expect(column(stub, row.id).name).toBe('New');
    expect(store(stub)).toHaveLength(0);
  });

  it('$translations writes each locale; null deletes one; the base entry writes the column', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.update('lz_fixture_status', {
      id: 's1',
      $translations: { name: { 'uk-UA': 'X', 'de-DE': 'Y' } },
    } as any, { context: SYSTEM });
    expect(tr(stub, 's1', 'name', 'uk-UA')).toBe('X');
    expect(tr(stub, 's1', 'name', 'de-DE')).toBe('Y');
    expect(column(stub, 's1').name).toBe('To do');
    await engine.update('lz_fixture_status', { id: 's1', $translations: { name: { 'de-DE': null } } } as any, { context: SYSTEM });
    expect(tr(stub, 's1', 'name', 'de-DE')).toBeUndefined();
    await engine.update('lz_fixture_status', { id: 's1', $translations: { name: { en: 'Base' } } } as any, { context: SYSTEM });
    expect(column(stub, 's1').name).toBe('Base');
    expect(column(stub, 's1').$translations).toBeUndefined();
  });

  it('refuses an unsupported locale by name, and a string that conflicts with the base entry', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await expect(engine.update('lz_fixture_status', {
      id: 's1', $translations: { name: { fr: 'Z' } },
    } as any, { context: SYSTEM })).rejects.toThrow(/fr/);
    await expect(engine.update('lz_fixture_status', {
      id: 's1', name: 'A', $translations: { name: { en: 'B' } },
    } as any, { context: SYSTEM })).rejects.toThrow(/name/);
    expect(store(stub).some((t) => t.locale === 'fr')).toBe(false);
  });
});

describe('AC-F9: pre-write reads read the base (ADR-0169 D3)', () => {
  it('alice updating sort_order leaves the en column and the uk translation alone', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.update('lz_fixture_status', { id: 's1', sort_order: 9 }, { context: ALICE });
    expect(column(stub, 's1')).toMatchObject({ name: 'To do', sort_order: 9 });
    expect(tr(stub, 's1', 'name', 'uk-UA')).toBe('Не розпочато');
  });

  it('a stored expression reading name stores the en value, also when alice writes the name', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const { STATUS } = await import('./__fixtures__/record-translation.testkit.js');
    engine.registry.unregisterObject?.('lz_fixture_status');
    engine.registry.registerObject({
      ...STATUS,
      fields: {
        ...STATUS.fields,
        label_copy: { name: 'label_copy', label: 'Copy', type: 'text', expression: { dialect: 'cel', source: 'record.name' } },
      },
    } as any);
    stub.storeFor('lz_fixture_status').get('s1')!.label_copy = 'To do';
    await engine.update('lz_fixture_status', { id: 's1', sort_order: 5 }, { context: ALICE });
    expect(column(stub, 's1').label_copy).toBe('To do');
    await engine.update('lz_fixture_status', { id: 's1', name: 'Нове ім\'я' }, { context: ALICE });
    expect(column(stub, 's1').name).toBe('To do');
    expect(column(stub, 's1').label_copy).toBe('To do');
    expect(tr(stub, 's1', 'name', 'uk-UA')).toBe('Нове ім\'я');
  });

  it('the validator\'s stored-row read asks for base values', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const seen: any[] = [];
    const original = engine.findOne.bind(engine);
    (engine as any).findOne = async (o: string, q: any, opts: any) => { seen.push(opts?.context ?? q?.context); return original(o, q, opts); };
    await engine.validate('lz_fixture_status', { id: 's1', sort_order: 4 }, { mode: 'update', context: ALICE } as any);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c?.__recordBaseValues === true)).toBe(true);
  });
});

describe('a predicate update cannot target a translation (ADR-0169 D4)', () => {
  it('refuses a writer in a translated locale naming a translatable field, and an explicit map', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await expect(engine.update('lz_fixture_status', { name: 'X' }, { where: { code: 'todo' }, multi: true, context: ALICE } as any))
      .rejects.toThrow(/by id/);
    await expect(engine.update('lz_fixture_status', { $translations: { name: { 'uk-UA': 'X' } } } as any, { where: { code: 'todo' }, multi: true, context: SYSTEM } as any))
      .rejects.toThrow(/by id/);
    expect(column(stub, 's1').name).toBe('To do');
  });

  it('still lets a base-locale writer update the column of many rows, and any writer other fields', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.update('lz_fixture_status', { name: 'Same' }, { where: { code: { $in: ['todo', 'doing'] } }, multi: true, context: BOB } as any);
    expect(column(stub, 's1').name).toBe('Same');
    await engine.update('lz_fixture_status', { sort_order: 7 }, { where: { code: 'todo' }, multi: true, context: ALICE } as any);
    expect(column(stub, 's1').sort_order).toBe(7);
  });
});

