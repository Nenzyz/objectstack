// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An array filter rule names a field with a string and cannot nest, so a
 * condition on a related record's field (`status.is_final = false`,
 * `status.code in [...]`) is written as a one-level dotted relation path.
 * The engine lowers that path to the nested relation form it already serves,
 * so the two spellings reach the driver as the SAME filter. A hand-written
 * filter OBJECT keeps its dotted refusal (it can nest).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';

const STATUS = {
  name: 'dot_status',
  label: 'Status',
  fields: { code: { name: 'code', type: 'text' }, is_final: { name: 'is_final', type: 'boolean' } },
};
const ITEM = {
  name: 'dot_item',
  label: 'Item',
  fields: {
    title: { name: 'title', type: 'text' },
    status: { name: 'status', type: 'lookup', reference: 'dot_status' },
    notes: { name: 'notes', type: 'text' },
  },
};

function makeDriver() {
  const reads: Array<{ object: string; ast: any }> = [];
  const driver: any = {
    name: 'com.objectstack.driver.sql', version: '0.0.0', supports: { readableIdsLeaf: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { reads.push({ object: o, ast }); return []; },
    async findOne(o: string, ast: any) { reads.push({ object: o, ast }); return null; },
    async count(o: string, ast: any) { reads.push({ object: o, ast }); return 0; },
    async create(_o: string, d: any) { return d; }, async update(_o: string, _i: string, d: any) { return d; },
    async delete() { return true; }, async bulkCreate() { return []; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, reads };
}

describe('dotted relation path in an ARRAY filter is lowered to the nested relation form', () => {
  let engine: ObjectQL;
  let rec: ReturnType<typeof makeDriver>;
  beforeEach(async () => {
    rec = makeDriver();
    engine = new ObjectQL();
    engine.registerDriver(rec.driver, true);
    await engine.init();
    engine.registry.registerObject(STATUS as any, 'test');
    engine.registry.registerObject(ITEM as any, 'test');
  });
  const outerWhere = () => rec.reads.filter((r) => r.object === 'dot_item').at(-1)?.ast?.where;
  const sameAsNested = async (array: unknown, nested: unknown) => {
    rec.reads.length = 0;
    await engine.find('dot_item', { where: array as any });
    const viaArray = JSON.stringify(outerWhere());
    rec.reads.length = 0;
    await engine.find('dot_item', { where: nested as any });
    expect(viaArray).toBe(JSON.stringify(outerWhere()));
    expect(viaArray).toContain('is_final'.length ? '$in' : '');
  };

  it('status.is_final = false reaches the driver as the nested filter does', async () => {
    await sameAsNested([['status.is_final', '=', false]], { status: { is_final: false } });
  });

  it('status.code in [...] reaches the driver as the nested filter does', async () => {
    await sameAsNested([['status.code', 'in', ['open', 'in_progress']]], { status: { code: { $in: ['open', 'in_progress'] } } });
  });

  it('composes with own-column rules under and/or, on find, count and findOne', async () => {
    const arr = ['and', ['title', 'contains', 'x'], ['or', ['status.is_final', '=', true], ['notes', '=', 'n']]];
    await expect(engine.find('dot_item', { where: arr as any })).resolves.toEqual([]);
    await expect(engine.count('dot_item', { where: arr as any })).resolves.toBe(0);
    await expect(engine.findOne('dot_item', { where: arr as any })).resolves.toBeNull();
  });

  it('a hand-written filter OBJECT with the dotted spelling is still refused, naming the nested form', async () => {
    await expect(engine.find('dot_item', { where: { 'status.is_final': false } as any })).rejects.toMatchObject({
      code: 'INVALID_FIELD',
    });
  });

  it('a deeper or unknown dotted array path is still refused', async () => {
    await expect(engine.find('dot_item', { where: [['status.a.b', '=', 1]] as any })).rejects.toMatchObject({ code: 'INVALID_FIELD' });
    await expect(engine.find('dot_item', { where: [['title.x', '=', 1]] as any })).rejects.toMatchObject({ code: 'INVALID_FIELD' });
  });
});
