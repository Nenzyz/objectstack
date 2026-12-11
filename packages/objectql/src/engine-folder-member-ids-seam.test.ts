// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0] The engine's seam for a `FolderMemberIds` leaf: the
 * comparand door admits a branded leaf, an unbranded copy is `INVALID_FILTER` /
 * 400, the leaf passes through to the driver UNCHANGED (nothing to compose),
 * and everything the engine never admits — a write verb, a `having`, a field
 * other than `id`, another object, a stranger's reader, a second datasource —
 * is refused `INTERNAL_ERROR` / 500 before any driver is asked.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { FolderMemberIds } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

interface SeenCall { verb: string; object: string; ast: any }

function makeRecordingDriver() {
  const calls: SeenCall[] = [];
  const driver: any = {
    name: 'recording', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) { calls.push({ verb: 'find', object, ast }); return []; },
    async findOne(object: string, ast: any) { calls.push({ verb: 'findOne', object, ast }); return null; },
    async count(object: string, ast: any) { calls.push({ verb: 'count', object, ast }); return 0; },
    async aggregate(object: string, ast: any) { calls.push({ verb: 'aggregate', object, ast }); return []; },
    async create(object: string, data: Record<string, unknown>) { calls.push({ verb: 'create', object, ast: data }); return data; },
    async update(object: string, _id: string, data: Record<string, unknown>) { calls.push({ verb: 'update', object, ast: data }); return data; },
    async updateMany(object: string, ast: any) { calls.push({ verb: 'updateMany', object, ast }); return 0; },
    async delete(object: string) { calls.push({ verb: 'delete', object, ast: null }); return true; },
    async deleteMany(object: string, ast: any) { calls.push({ verb: 'deleteMany', object, ast }); return 0; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, calls };
}

const CONTACT = { name: 'fm_contact', label: 'Contact', fields: { name: { name: 'name', type: 'text' } } };
const MEMBER = { name: 'sys_list_folder_member', label: 'Member', fields: { folder: { name: 'folder', type: 'text' } } };
const OTHER = { name: 'fm_other', label: 'Other', fields: { name: { name: 'name', type: 'text' } } };

type Thrown = (Error & { code?: string; status?: number }) | null;
const refusalOf = async (p: Promise<unknown>): Promise<Thrown> => p.then(() => null, (e: any) => e);
const envelopeOf = (err: Thrown) => ({ code: err?.code, status: err?.status });
const INVALID_FILTER = { code: 'INVALID_FILTER', status: 400 };
const FAULT = { code: 'INTERNAL_ERROR', status: 500 };

const leaf = (o: Partial<{ object: string; folder: string; reader: string }> = {}) =>
  FolderMemberIds.of({ object: 'fm_contact', folder: 'f1', reader: 'alice', ...o });
const alice = { userId: 'alice', positions: [], permissions: [] } as any;

describe('[ADR-0159 D6] the engine seam and a FolderMemberIds leaf', () => {
  let engine: ObjectQL;
  let calls: SeenCall[];

  beforeEach(async () => {
    const rec = makeRecordingDriver();
    calls = rec.calls;
    engine = new ObjectQL();
    engine.registerDriver(rec.driver, true);
    await engine.init();
    for (const o of [CONTACT, MEMBER, OTHER]) engine.registry.registerObject(o as any, 'test');
    calls.length = 0;
  });

  it('a branded leaf passes through to the driver unchanged on every read verb', async () => {
    const where = () => ({ id: { $in: leaf() } });
    await engine.find('fm_contact', { where: where(), context: alice });
    await engine.findOne('fm_contact', { where: where(), context: alice });
    await engine.count('fm_contact', { where: where(), context: alice });
    await engine.aggregate('fm_contact', { where: where(), aggregations: [{ function: 'count', alias: 'n' }], context: alice });
    expect(calls.map((c) => c.verb)).toEqual(['find', 'findOne', 'count', 'aggregate']);
    for (const c of calls) {
      const got = c.ast.where.id.$in;
      expect(got, c.verb).toMatchObject({ object: 'fm_contact', folder: 'f1', reader: 'alice' });
      // The brand survived: the driver evaluates it or refuses it, and a clone could do neither.
      expect(Object.getOwnPropertySymbols(got).length, c.verb).toBe(1);
    }
  });

  it('composes under $and, $or and $not like any $in', async () => {
    await engine.find('fm_contact', { where: { $and: [{ name: 'x' }, { $or: [{ id: { $in: leaf() } }, { $not: { id: { $in: leaf({ folder: 'f2' }) } } }] }] }, context: alice });
    expect(calls).toHaveLength(1);
  });

  it('an unbranded copy (JSON, structured clone, spread) is INVALID_FILTER / 400 — never an empty list, no driver call', async () => {
    const l = leaf();
    for (const copy of [JSON.parse(JSON.stringify(l)), structuredClone(l), { ...l }]) {
      const err = await refusalOf(engine.find('fm_contact', { where: { id: { $in: copy } }, context: alice }));
      expect(envelopeOf(err)).toEqual(INVALID_FILTER);
    }
    expect(calls).toHaveLength(0);
  });

  it('$nin is not a place the door admits: INVALID_FILTER / 400, no driver call', async () => {
    const err = await refusalOf(engine.find('fm_contact', { where: { id: { $nin: leaf() } }, context: alice }));
    expect(envelopeOf(err)).toEqual(INVALID_FILTER);
    expect(calls).toHaveLength(0);
  });

  it('a field other than id, a list member, equality, and a nested relation are refused INTERNAL_ERROR / 500 — no driver call', async () => {
    const wheres: unknown[] = [
      { name: { $in: leaf() } },
      { id: { $in: [leaf()] } },
      { id: leaf() },
      { account: { id: { $in: leaf() } } },
    ];
    for (const where of wheres) {
      const err = await refusalOf(engine.find('fm_contact', { where: where as any, context: alice }));
      expect(envelopeOf(err), JSON.stringify(where)).toMatchObject(FAULT);
    }
    expect(calls).toHaveLength(0);
  });

  it('a leaf naming another object than the listed one is refused INTERNAL_ERROR / 500', async () => {
    const err = await refusalOf(engine.find('fm_other', { where: { id: { $in: leaf() } }, context: alice }));
    expect(envelopeOf(err)).toMatchObject(FAULT);
    expect(err!.message).toMatch(/names 'fm_contact', not the listed object 'fm_other'/);
    expect(calls).toHaveLength(0);
  });

  it('a write verb, a having and an aggregation filter are refused INTERNAL_ERROR / 500', async () => {
    const where = { id: { $in: leaf() } };
    const answers = await Promise.all([
      refusalOf(engine.delete('fm_contact', { where, multi: true, context: alice } as any)),
      refusalOf(engine.update('fm_contact', { name: 'z' }, { where, multi: true, context: alice } as any)),
      refusalOf(engine.aggregate('fm_contact', { aggregations: [{ function: 'count', alias: 'n' }], having: where, context: alice } as any)),
      refusalOf(engine.aggregate('fm_contact', { aggregations: [{ function: 'count', alias: 'n', filter: where }], context: alice } as any)),
    ]);
    for (const err of answers) expect(envelopeOf(err)).toMatchObject(FAULT);
    expect(calls.filter((c) => c.verb !== 'find')).toHaveLength(0);
  });

  it('the reader must be the caller: a stranger\'s leaf is refused, the caller\'s and the delegator\'s are served, a system context is exempt', async () => {
    const stranger = await refusalOf(engine.find('fm_contact', { where: { id: { $in: leaf({ reader: 'mallory' }) } }, context: alice }));
    expect(envelopeOf(stranger)).toMatchObject(FAULT);
    expect(stranger!.message).toMatch(/whose reader is not the caller/);
    expect(calls).toHaveLength(0);

    await engine.find('fm_contact', { where: { id: { $in: leaf() } }, context: alice });
    await engine.find('fm_contact', { where: { id: { $in: leaf({ reader: 'boss' }) } }, context: { userId: 'agent', onBehalfOf: { userId: 'boss' }, positions: [], permissions: [] } as any });
    await engine.find('fm_contact', { where: { id: { $in: leaf({ reader: 'whoever' }) } }, context: { isSystem: true, positions: [], permissions: [] } as any });
    expect(calls).toHaveLength(3);
  });

  it('an object on another datasource than sys_list_folder_member is refused: no driver evaluates a subquery across two', async () => {
    const other = makeRecordingDriver();
    engine.registerDriver({ ...other.driver, name: 'second' } as any);
    engine.registry.registerObject({ ...OTHER, name: 'fm_remote', datasource: 'second' } as any, 'test');
    const err = await refusalOf(engine.find('fm_remote', { where: { id: { $in: leaf({ object: 'fm_remote' }) } }, context: alice }));
    expect(envelopeOf(err)).toMatchObject(FAULT);
    expect(err!.message).toMatch(/subquery across two datasources/);
    expect(other.calls).toHaveLength(0);
  });
});
