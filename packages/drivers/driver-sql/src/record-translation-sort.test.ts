// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D6] AC-S3 (sort): an order on a translatable field, with
 * `options.translatedOrder` set by the engine, orders by the served value:
 * `COALESCE(<the locale's translation from the store>, <column>)`, ties by `id`.
 * Measured on SQLite always and on PostgreSQL when `OS_TEST_POSTGRES_URL` is set.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './index.js';
import { PG_CELL, dialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const SHAPES = [
  { name: 'lz_sort_status', fields: { code: { type: 'string' }, name: { type: 'string' } } },
  {
    name: 'sys_record_translation',
    fields: {
      object_name: { type: 'string' }, record_id: { type: 'string' }, field_name: { type: 'string' },
      locale: { type: 'string' }, value: { type: 'text' },
    },
  },
] as any[];

const OPTS = { bypassTenantAudit: true } as const;
const order = (rows: any[]) => rows.map((r) => r.code);

function suite(cell: DialectCell) {
  describe.skipIf(!cell.available)(`ADR-0169 D6 translated sort on ${cell.id}`, () => {
    let driver: SqlDriver;

    beforeEach(async () => {
      driver = new SqlDriver(cell.config());
      for (const t of ['lz_sort_status', 'sys_record_translation']) await driver.execute(`drop table if exists ${t}`).catch(() => {});
      await driver.initObjects(SHAPES);
      // Column order (en): Apple < Banana < Cherry < Date.
      for (const [id, code, name] of [['1', 'a', 'Apple'], ['2', 'b', 'Banana'], ['3', 'c', 'Cherry'], ['4', 'd', 'Date']]) {
        await driver.create('lz_sort_status', { id, code, name }, OPTS);
      }
      // uk order: Date(Яблуко-less)… translations reverse the column order for 1..3; row 4 has none (falls back to the column).
      const put = (rid: string, locale: string, value: string) => driver.create('sys_record_translation', {
        object_name: 'lz_sort_status', record_id: rid, field_name: 'name', locale, value,
      }, OPTS);
      await put('1', 'uk-UA', 'Яблуко');
      await put('2', 'uk-UA', 'Банан');
      await put('3', 'uk-UA', 'Вишня');
      await put('1', 'de-DE', 'Apfel'); // another locale: never read for uk-UA
    });

    afterEach(async () => {
      for (const t of ['lz_sort_status', 'sys_record_translation']) await driver.execute(`drop table if exists ${t}`).catch(() => {});
      await driver.disconnect();
    });

    it('orders by the translation, falling back to the column where there is none', async () => {
      const rows = await driver.find('lz_sort_status', { orderBy: [{ field: 'name', order: 'asc' }] } as any,
        { ...OPTS, translatedOrder: { locale: 'uk-UA', fields: ['name'] } } as any);
      // Банан(2) < Вишня(3) < Яблуко(1); Date(4) is Latin and sorts after Cyrillic or before it by collation, never between them.
      const uk = order(rows).filter((c) => c !== 'd');
      expect(uk).toEqual(['b', 'c', 'a']);
    });

    it('descends, and breaks ties by id', async () => {
      const rows = await driver.find('lz_sort_status', { orderBy: [{ field: 'name', order: 'desc' }] } as any,
        { ...OPTS, translatedOrder: { locale: 'uk-UA', fields: ['name'] } } as any);
      expect(order(rows).filter((c) => c !== 'd')).toEqual(['a', 'c', 'b']);
    });

    it('without translatedOrder the column orders, as before', async () => {
      const rows = await driver.find('lz_sort_status', { orderBy: [{ field: 'name', order: 'asc' }] } as any, OPTS as any);
      expect(order(rows)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('a field not named in translatedOrder orders by its column', async () => {
      const rows = await driver.find('lz_sort_status', { orderBy: [{ field: 'code', order: 'desc' }] } as any,
        { ...OPTS, translatedOrder: { locale: 'uk-UA', fields: ['name'] } } as any);
      expect(order(rows)).toEqual(['d', 'c', 'b', 'a']);
    });
  });
}

suite(dialectCell('sqlite'));
suite(PG_CELL);

describe('ADR-0169 D6: translatedSort is declared only on the dialects measured (F3)', () => {
  const caps = (client: string, connection: any = {}) => new SqlDriver({ client, connection } as any).supports.translatedSort;
  it('declares it on SQLite and PostgreSQL', () => {
    expect(caps('better-sqlite3', { filename: ':memory:' })).toBe(true);
    expect(caps('pg', { host: '127.0.0.1' })).toBe(true);
  });
  it('declares nothing on MySQL, SQL Server and Oracle: those order by the column', () => {
    expect(caps('mysql2', { host: '127.0.0.1' })).toBeFalsy();
    expect(caps('mssql', { server: '127.0.0.1' })).toBeFalsy();
    expect(caps('oracledb', { connectString: 'x' })).toBeFalsy();
  });
});
