// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D2] AC-F5: translations are the record's: tenancy, delete, recycle
 * bin restore and purge, and field security (`carol`).
 */

import { describe, expect, it } from 'vitest';
import { ALICE, SYSTEM, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

const store = (stub: any) => Array.from(stub.storeFor('sys_record_translation').values()) as any[];

describe('AC-F5: tenancy (ADR-0169 D2)', () => {
  it('one organization never reads another\'s translation of the same record id', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    stub.storeFor('lz_fixture_status').get('s1')!.organization_id = 'org_a';
    // org_b holds a translation of ITS own row that happens to share the id.
    stub.storeFor('sys_record_translation').set('b', {
      id: 'b', object_name: 'lz_fixture_status', record_id: 's1', field_name: 'name', locale: 'uk-UA', value: 'B-ukr', organization_id: 'org_b',
    });
    stub.storeFor('sys_record_translation').get('s1-name-uk-UA')!.organization_id = 'org_a';
    const rows = await engine.find('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    expect(rows[0].name).toBe('Не розпочато');
    stub.storeFor('lz_fixture_status').get('s1')!.organization_id = 'org_b';
    const other = await engine.find('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    expect(other[0].name).toBe('B-ukr');
  });

  it('hands the record read\'s driver options to the store read', async () => {
    const { engine, driver, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const seen: Array<{ object: string; options: any }> = [];
    const find = driver.find.bind(driver);
    driver.find = async (o: string, ast: any, options: any) => { seen.push({ object: o, options }); return find(o, ast, options); };
    await engine.find('lz_fixture_status', {}, { context: { ...ALICE, tenantId: 'org_a' } as any });
    const record = seen.find((s) => s.object === 'lz_fixture_status')!;
    const tr = seen.find((s) => s.object === 'sys_record_translation')!;
    expect(tr.options?.tenantId).toBe(record.options?.tenantId);
  });

  it('stamps a translation with the record\'s organization', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    stub.storeFor('lz_fixture_status').get('s2')!.organization_id = 'org_a';
    await engine.update('lz_fixture_status', { id: 's2', name: 'У роботі' }, { context: ALICE });
    const t = store(stub).find((x) => x.record_id === 's2' && x.field_name === 'name' && x.value === 'У роботі');
    expect(t.organization_id).toBe('org_a');
  });
});

describe('AC-F5: delete, recycle-bin restore and purge (ADR-0169 D2)', () => {
  it('deleting a row removes its translations', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.delete('lz_fixture_status', { where: { id: 's1' }, context: SYSTEM } as any);
    expect(store(stub).filter((t) => t.record_id === 's1')).toHaveLength(0);
    expect(store(stub).filter((t) => t.record_id === 's2')).toHaveLength(1);
  });

  it('a multi-row delete removes the translations of every matched row', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    await engine.delete('lz_fixture_status', { where: { id: { $in: ['s1', 's2'] } }, multi: true, context: SYSTEM } as any);
    expect(store(stub)).toHaveLength(0);
  });

  it('keeps the translations of other objects\' records of the same id', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    stub.storeFor('sys_record_translation').set('x', { id: 'x', object_name: 'other_object', record_id: 's1', field_name: 'name', locale: 'uk-UA', value: 'keep' });
    await engine.delete('lz_fixture_status', { where: { id: 's1' }, context: SYSTEM } as any);
    expect(store(stub).map((t) => t.id)).toContain('x');
  });
});

describe('AC-F5: field security (ADR-0169 D2)', () => {
  it('never serves carol the description or its translations, also under translations: all', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    // carol may not read `description`: field security removes the key from the row.
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      await next();
      if (ctx.context?.userId === 'carol' && Array.isArray(ctx.result)) for (const r of ctx.result) delete r.description;
    }, { object: 'lz_fixture_status' });
    const rows = await engine.find('lz_fixture_status', { translations: 'all' } as any, { context: { userId: 'carol', locale: 'uk-UA' } });
    for (const r of rows) {
      expect('description' in r).toBe(false);
      expect(r.$translations.description).toBeUndefined();
      expect(r.$translations.name).toBeDefined();
    }
  });
});

describe('F8: a row without an organization never takes another tenant\'s translation (ADR-0169 D2)', () => {
  it('takes only an unstamped entry, else the base', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const tr = stub.storeFor('sys_record_translation');
    tr.delete('s1-name-uk-UA');
    const put = (id: string, org: string | null, value: string) => tr.set(id, {
      id, object_name: 'lz_fixture_status', record_id: 's1', field_name: 'name', locale: 'uk-UA', value, organization_id: org,
    });
    put('x1', 'org_b', 'B-ukr');
    put('x2', 'org_a', 'A-ukr');
    const read = async () => (await engine.find('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE }))[0]!.name;
    expect(await read()).toBe('To do');
    put('x3', null, 'Shared-ukr');
    expect(await read()).toBe('Shared-ukr');
  });

  it('a projection that omits the tenant column still matches the record\'s own organization', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    stub.storeFor('lz_fixture_status').get('s1')!.organization_id = 'org_a';
    const tr = stub.storeFor('sys_record_translation');
    tr.delete('s1-name-uk-UA');
    tr.set('x1', { id: 'x1', object_name: 'lz_fixture_status', record_id: 's1', field_name: 'name', locale: 'uk-UA', value: 'B-ukr', organization_id: 'org_b' });
    tr.set('x2', { id: 'x2', object_name: 'lz_fixture_status', record_id: 's1', field_name: 'name', locale: 'uk-UA', value: 'A-ukr', organization_id: 'org_a' });
    const rows = await engine.find('lz_fixture_status', { where: { id: 's1' }, fields: ['name'] }, { context: ALICE });
    expect(rows[0]).toEqual({ name: 'A-ukr' });
  });
});
