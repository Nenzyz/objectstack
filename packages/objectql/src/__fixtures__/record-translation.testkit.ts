// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169] The generic fixture app of the translatable-field acceptance tests
 * (AC-F1 .. AC-F9): `lz_fixture_status` (`code` unique; `name` and `description`
 * translatable; `sort_order`), `lz_fixture_task` (`title`; `status` lookup),
 * `i18n: { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] }`,
 * and a recording in-memory driver. Nothing here names an application.
 */

import { ObjectQL } from '../engine.js';

export const STATUS = {
  name: 'lz_fixture_status',
  label: 'Fixture Status',
  nameField: 'name',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    code: { name: 'code', label: 'Code', type: 'text' as const, unique: true },
    name: { name: 'name', label: 'Name', type: 'text' as const, required: true, translatable: true },
    description: { name: 'description', label: 'Description', type: 'textarea' as const, translatable: true },
    sort_order: { name: 'sort_order', label: 'Sort', type: 'number' as const },
  },
};

export const TASK = {
  name: 'lz_fixture_task',
  label: 'Fixture Task',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
    status: { name: 'status', label: 'Status', type: 'lookup' as const, reference: 'lz_fixture_status' },
  },
};

export const I18N = { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] };

export const ALICE = { userId: 'alice', locale: 'uk-UA' };
export const BOB = { userId: 'bob', locale: 'en' };
export const SYSTEM = { isSystem: true, userId: 'usr_system' };

export type Row = Record<string, any>;

/** A recording in-memory driver: the stores, and every `find` it answered. */
export function makeRecordingDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const reads: Array<{ object: string; where: any }> = [];
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let nextId = 0;
  const cond = (row: Row, key: string, v: any): boolean => {
    if (key === '$or') return (v as any[]).some((w) => matches(row, w));
    if (key === '$and') return (v as any[]).every((w) => matches(row, w));
    if (key === '$not') return !matches(row, v);
    const val = row[key] ?? null;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.entries(v).every(([op, x]: [string, any]) => {
        if (op === '$eq') return val === x;
        if (op === '$ne') return val !== x;
        if (op === '$in') return (x as any[]).includes(val);
        if (op === '$nin') return !(x as any[]).includes(val);
        if (op === '$contains') return typeof val === 'string' && val.toLowerCase().includes(String(x).toLowerCase());
        if (op === '$icontains') return typeof val === 'string' && val.toLowerCase().includes(String(x).toLowerCase());
        if (op === '$notContains') return typeof val !== 'string' || !val.toLowerCase().includes(String(x).toLowerCase());
        if (op === '$startsWith') return typeof val === 'string' && val.toLowerCase().startsWith(String(x).toLowerCase());
        if (op === '$endsWith') return typeof val === 'string' && val.toLowerCase().endsWith(String(x).toLowerCase());
        if (op === '$null') return (val === null) === x;
        return true;
      });
    }
    return val === (v ?? null);
  };
  const project = (row: Row, fields: unknown): Row => (Array.isArray(fields) && fields.length
    ? Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]))
    : { ...row });
  const matches = (row: Row, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]) => cond(row, k, v));
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string, ast: any) {
      reads.push({ object, where: ast?.where });
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => project(r, ast?.fields));
    },
    async findOne(object: string, ast: any) {
      reads.push({ object, where: ast?.where });
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return project(r, ast?.fields);
      return null;
    },
    async create(object: string, data: Row) {
      nextId += 1;
      const id = data.id ?? `r_${nextId}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Row) {
      const s = storeFor(object);
      const cur = s.get(id);
      if (!cur) return null;
      const next = { ...cur, ...data, id };
      s.set(id, next);
      return { ...next };
    },
    async upsert(object: string, data: Row) {
      return data.id && storeFor(object).has(data.id) ? this.update(object, data.id, data) : this.create(object, data);
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async deleteMany(object: string, ast: any) {
      const hit = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      for (const r of hit) storeFor(object).delete(r.id);
      return hit.length;
    },
    async updateMany(object: string, ast: any, data: Row) {
      const rows = await this.find(object, ast);
      for (const r of rows) storeFor(object).set(r.id, { ...r, ...data, id: r.id });
      return rows.length;
    },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, stores, reads, storeFor };
}

/** The engine with both fixture objects, the store object, and the i18n declared. */
export async function makeFixtureEngine(i18n: typeof I18N | undefined = I18N) {
  const engine = new ObjectQL();
  const stub = makeRecordingDriver();
  engine.registerDriver(stub.driver, true);
  await engine.init();
  engine.registry.registerObject(STATUS as any);
  engine.registry.registerObject(TASK as any);
  engine.registry.registerObject({
    name: 'sys_record_translation', label: 'Record Translation', managedBy: 'engine-owned',
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      object_name: { name: 'object_name', type: 'text' as const },
      record_id: { name: 'record_id', type: 'text' as const },
      field_name: { name: 'field_name', type: 'text' as const },
      locale: { name: 'locale', type: 'text' as const },
      value: { name: 'value', type: 'textarea' as const },
    },
  } as any);
  if (i18n) engine.setRecordDataLocales(i18n);
  return { engine, ...stub };
}

/** Seed two statuses and a task through the store directly (the write path is AC-F4's subject). */
export function seedStatuses(stub: ReturnType<typeof makeRecordingDriver>) {
  const status = stub.storeFor('lz_fixture_status');
  status.set('s1', { id: 's1', code: 'todo', name: 'To do', description: 'Not started', sort_order: 1 });
  status.set('s2', { id: 's2', code: 'doing', name: 'In progress', description: 'Underway', sort_order: 2 });
  status.set('s3', { id: 's3', code: 'done', name: 'Done', description: 'Finished', sort_order: 3 });
  const tr = stub.storeFor('sys_record_translation');
  const put = (rid: string, field: string, locale: string, value: string) =>
    tr.set(`${rid}-${field}-${locale}`, { id: `${rid}-${field}-${locale}`, object_name: 'lz_fixture_status', record_id: rid, field_name: field, locale, value });
  put('s1', 'name', 'uk-UA', 'Не розпочато');
  put('s2', 'name', 'uk-UA', 'В роботі');
  put('s1', 'description', 'uk-UA', 'Ще не почато');
  // s3 has no uk translation: the column answers.
  stub.storeFor('lz_fixture_task').set('t1', { id: 't1', title: 'Write ADR', status: 's1' });
}
