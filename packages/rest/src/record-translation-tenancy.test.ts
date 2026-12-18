// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D2] Tenancy of translations over a REAL tenant-scoped SQL driver
 * (the engine's own stub-driver proof is `objectql/src/record-translation-lifecycle.test.ts`):
 * two organizations hold a record of the same object, each with its own translation; a
 * reader of one never reads the other's, in the overlay, in a filter and in a sort; a
 * translation is stamped with its record's organization; an unscoped (system) read
 * resolves each row by the row's own organization.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

const OBJ = 'lz_tenant_status';
const A = { userId: 'u_a', tenantId: 'org_a', locale: 'uk-UA' } as any;
const B = { userId: 'u_b', tenantId: 'org_b', locale: 'uk-UA' } as any;
const SYS = { isSystem: true, userId: 'usr_system', locale: 'uk-UA' } as any;

describe('[ADR-0169 D2] translations are tenant-scoped on a real SQL driver', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;

  beforeAll(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.setTenancyPostureProvider(() => 'isolated');
    engine.registerApp({
      id: 'com.objectstack.qa.record-translation-tenancy', name: 'Record translation tenancy', version: '1.0.0', type: 'plugin', scope: 'system',
      objects: [
        { name: OBJ, label: 'Status', nameField: 'name', sharingModel: 'public_read_write', fields: {
          name: { name: 'name', type: 'text', translatable: true }, code: { name: 'code', type: 'text' },
        } },
        { name: 'sys_record_translation', label: 'Record Translation', managedBy: 'engine-owned', fields: {
          object_name: { name: 'object_name', type: 'text' }, record_id: { name: 'record_id', type: 'text' },
          field_name: { name: 'field_name', type: 'text' }, locale: { name: 'locale', type: 'text' }, value: { name: 'value', type: 'textarea' },
        } },
      ],
    } as never);
    await engine.syncSchemas();
    engine.setRecordDataLocales({ defaultLocale: 'en', supportedLocales: ['en', 'uk-UA'] });
    // The same record id in two organizations is a collision a primary key forbids; each org holds its own row.
    await engine.insert(OBJ, { id: 'sa', code: 'todo', name: 'To do' }, { context: A } as never);
    await engine.insert(OBJ, { id: 'sb', code: 'todo', name: 'To do' }, { context: B } as never);
    await engine.update(OBJ, { id: 'sa', name: 'А-Не розпочато' }, { context: A } as never);
    await engine.update(OBJ, { id: 'sb', name: 'Б-Не розпочато' }, { context: B } as never);
  });

  afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });

  const names = (rows: any[]) => rows.map((r) => r.name).sort();

  it('stamps each translation with its record\'s organization', async () => {
    const rows = await (driver as any).find('sys_record_translation', { object: 'sys_record_translation' }, { bypassTenantAudit: true });
    const byRecord = Object.fromEntries(rows.map((r: any) => [r.record_id, r.organization_id]));
    expect(byRecord).toEqual({ sa: 'org_a', sb: 'org_b' });
  });

  it('serves each organization its own translation, never the other\'s', async () => {
    expect(names(await engine.find(OBJ, {}, { context: A }))).toEqual(['А-Не розпочато']);
    expect(names(await engine.find(OBJ, {}, { context: B }))).toEqual(['Б-Не розпочато']);
  });

  it('a filter by another organization\'s translation finds nothing; by one\'s own it finds the row', async () => {
    expect(await engine.find(OBJ, { where: { name: { $contains: 'Б-' } } }, { context: A })).toHaveLength(0);
    expect(await engine.find(OBJ, { where: { name: { $contains: 'А-' } } }, { context: A })).toHaveLength(1);
  });

  it('a sort reads only the organization\'s own translations', async () => {
    const rows = await engine.find(OBJ, { orderBy: [{ field: 'name', order: 'asc' }] } as any, { context: A });
    expect(names(rows)).toEqual(['А-Не розпочато']);
  });

  it('an unscoped system read resolves each row by its own organization', async () => {
    const rows = await engine.find(OBJ, {}, { context: SYS });
    expect(Object.fromEntries(rows.map((r: any) => [r.id, r.name]))).toEqual({ sa: 'А-Не розпочато', sb: 'Б-Не розпочато' });
  });
});
