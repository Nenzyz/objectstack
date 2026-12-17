// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D2, AC-F5] A record's translations travel with the record through
 * the recycle bin: the entry's snapshot carries them, a restore writes them back
 * under the original record id, and a purge leaves none behind.
 */

import { describe, expect, it } from 'vitest';
import { RECORD_TRANSLATION_OBJECT, RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { ObjectQL } from '../engine.js';

type Row = Record<string, any>;

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { let s = stores.get(o); if (!s) { s = new Map(); stores.set(o, s); } return s; };
  let n = 0;
  const matches = (row: Row, where: any, options: any): boolean => {
    if (options?.tenantId !== undefined && 'organization_id' in row && row.organization_id !== options.tenantId) return false;
    if (!where) return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k.startsWith('$')) return true;
      if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.some((x: unknown) => String(x) === String(row[k]));
      return (row[k] ?? null) === (v ?? null);
    });
  };
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {},
    rowsOf: (o: string) => Array.from(storeFor(o).values()),
    seed(o: string, row: Row) { storeFor(o).set(String(row.id), { ...row }); },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(o: string, ast: any, options: any) { return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where, options)).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any, options: any) { for (const r of storeFor(o).values()) if (matches(r, ast?.where, options)) return { ...r }; return null; },
    async create(o: string, data: Row) { n += 1; const id = data.id ?? `r_${n}`; const row = JSON.parse(JSON.stringify({ ...data, id })); storeFor(o).set(id, row); return { ...row }; },
    async update(o: string, id: string, data: Row) { const cur = storeFor(o).get(String(id)); const up = { ...cur, ...data, id }; storeFor(o).set(String(id), up); return { ...up }; },
    async delete(o: string, id: string, options: any) { const r = storeFor(o).get(String(id)); if (!r || !matches(r, undefined, options)) return false; return storeFor(o).delete(String(id)); },
    async deleteMany(o: string, ast: any, options: any) { const hit = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where, options)); for (const r of hit) storeFor(o).delete(String(r.id)); return hit.length; },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
  };
  return driver;
}

const ITEM = {
  name: 'lz_item', label: 'Item',
  fields: {
    id: { name: 'id', type: 'text' as const },
    name: { name: 'name', type: 'text' as const, translatable: true },
    organization_id: { name: 'organization_id', type: 'text' as const },
  },
};
const BIN = {
  name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned',
  fields: { ...RECYCLE_BIN_ENTRY_FIELDS, organization_id: { name: 'organization_id', type: 'lookup' as const, reference: 'sys_organization' } },
};
const STORE = {
  name: RECORD_TRANSLATION_OBJECT, label: 'Record Translation', managedBy: 'engine-owned',
  fields: {
    id: { name: 'id', type: 'text' as const }, object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const }, field_name: { name: 'field_name', type: 'text' as const },
    locale: { name: 'locale', type: 'text' as const }, value: { name: 'value', type: 'textarea' as const },
    organization_id: { name: 'organization_id', type: 'text' as const },
  },
};
const ORG1 = { context: { userId: 'u_alice', tenantId: 'org_1', locale: 'uk-UA' } } as const;

async function setup() {
  const engine = new ObjectQL();
  engine.setTenancyPostureProvider(() => 'isolated');
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [ITEM, BIN, STORE]) engine.registry.registerObject(o as any, '__test__');
  engine.setRecordDataLocales({ defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] });
  driver.seed('lz_item', { id: 'i1', name: 'Open', organization_id: 'org_1' });
  driver.seed(RECORD_TRANSLATION_OBJECT, { id: 't1', object_name: 'lz_item', record_id: 'i1', field_name: 'name', locale: 'uk-UA', value: 'Відкрито', organization_id: 'org_1' });
  driver.seed(RECORD_TRANSLATION_OBJECT, { id: 't2', object_name: 'lz_item', record_id: 'i1', field_name: 'name', locale: 'de-DE', value: 'Offen', organization_id: 'org_1' });
  return { engine, driver };
}

describe('AC-F5: translations through the recycle bin (ADR-0169 D2)', () => {
  it('delete removes the live translations and the entry\'s snapshot carries them', async () => {
    const { engine, driver } = await setup();
    await engine.delete('lz_item', { where: { id: 'i1' }, ...ORG1 });
    expect(driver.rowsOf(RECORD_TRANSLATION_OBJECT)).toHaveLength(0);
    const [entry] = driver.rowsOf('sys_recycle_bin');
    const row = entry.snapshot.rows[0];
    expect(row.translations).toEqual(expect.arrayContaining([
      { field: 'name', locale: 'uk-UA', value: 'Відкрито' },
      { field: 'name', locale: 'de-DE', value: 'Offen' },
    ]));
    expect(row.translations).toHaveLength(2);
  });

  it('restore writes the translations back under the original record id and tenant', async () => {
    const { engine, driver } = await setup();
    await engine.delete('lz_item', { where: { id: 'i1' }, ...ORG1 });
    const [entry] = driver.rowsOf('sys_recycle_bin');
    await engine.restore(entry.id, ORG1);
    const back = driver.rowsOf(RECORD_TRANSLATION_OBJECT);
    expect(back.map((t: any) => [t.record_id, t.locale, t.value, t.organization_id]).sort()).toEqual([
      ['i1', 'de-DE', 'Offen', 'org_1'], ['i1', 'uk-UA', 'Відкрито', 'org_1'],
    ]);
    const read = await engine.findOne('lz_item', { where: { id: 'i1' } }, ORG1);
    expect(read!.name).toBe('Відкрито');
  });

  it('purge leaves no translation behind', async () => {
    const { engine, driver } = await setup();
    await engine.delete('lz_item', { where: { id: 'i1' }, ...ORG1 });
    const [entry] = driver.rowsOf('sys_recycle_bin');
    await engine.purge(entry.id, ORG1 as any);
    expect(driver.rowsOf('sys_recycle_bin')).toHaveLength(0);
    expect(driver.rowsOf(RECORD_TRANSLATION_OBJECT)).toHaveLength(0);
  });
});
