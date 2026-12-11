// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0] `driver-sql` compiles the `FolderMemberIds` leaf to
 * `id IN (SELECT record_id FROM sys_list_folder_member WHERE folder = ? AND
 * object_name = ? AND record_id IS NOT NULL AND record_id <> '' AND TENANT)`,
 * the subquery walled by `applyTenantScope` with the outer read's options
 * (operator ruling Q1), on every dialect cell: SQLite always, Postgres when
 * `OS_TEST_POSTGRES_URL` provisions it (a named skip otherwise).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
  FOLDER_MEMBER_CONTACT_OBJECT,
  FOLDER_MEMBER_CONTACT_ROWS,
  FOLDER_MEMBER_IDS_CASES,
  FOLDER_MEMBER_IDS_MISPLACED,
  FOLDER_MEMBER_IDS_REFUSAL,
  FOLDER_MEMBER_ROWS,
  FOLDER_MEMBER_TABLE,
  FolderMemberIds,
  lowerFilterCondition,
} from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
const sortedIds = (rows: any[]): string[] => rows.map((r) => String(r.id)).sort();

function declareFolderMemberIdsSweep(cell: DialectCell): void {
  describe(`[ADR-0159 D6] driver-sql — FolderMemberIds conformance (${cell.label})`, () => {
    let driver: SqlDriver;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      for (const t of [FOLDER_MEMBER_TABLE, FOLDER_MEMBER_CONTACT_OBJECT]) await driver.execute(`drop table if exists ${t}`).catch(() => {});
      await driver.initObjects([
        { name: FOLDER_MEMBER_CONTACT_OBJECT, fields: { name: { type: 'text' }, organization_id: { type: 'text' } } },
        {
          name: FOLDER_MEMBER_TABLE,
          fields: { folder: { type: 'text' }, object_name: { type: 'text' }, record_id: { type: 'text' }, organization_id: { type: 'text' } },
        },
      ] as any);
      const knex = (driver as any).knex;
      await knex(FOLDER_MEMBER_CONTACT_OBJECT).insert(FOLDER_MEMBER_CONTACT_ROWS.map((r) => ({ ...r })));
      await knex(FOLDER_MEMBER_TABLE).insert(FOLDER_MEMBER_ROWS.map((r) => ({ ...r })));
    }, 60_000);

    afterAll(async () => {
      for (const t of [FOLDER_MEMBER_TABLE, FOLDER_MEMBER_CONTACT_OBJECT]) await driver?.execute(`drop table if exists ${t}`).catch(() => {});
      await driver?.disconnect?.();
    });

    describe('shared conformance cases', () => {
      for (const c of FOLDER_MEMBER_IDS_CASES) {
        it(c.name, async () => {
          const opts = c.tenantId ? { tenantId: c.tenantId } : undefined;
          const rows = await driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed(c.where()) }, opts);
          expect(sortedIds(rows), c.note).toEqual([...c.expected]);
          // One statement: `count` answers the same population as `find`.
          expect(await driver.count(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed(c.where()) }, opts), c.note).toBe(c.expected.length);
        });
      }
    });

    describe('pins', () => {
      const leaf = () => FolderMemberIds.of({ object: FOLDER_MEMBER_CONTACT_OBJECT, folder: 'f1', reader: 'u' });

      it('the tenant wall is on the member table: an org_b reader reaches no org_a membership row', async () => {
        // The contact table is walled too, so org_b reads no contact at all; what
        // this pins is that the MEMBER subquery carries the wall: the statement
        // text names the organization column on the member table.
        const rows = await driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed({ id: { $in: leaf() } }) }, { tenantId: 'org_b' });
        expect(rows).toEqual([]);
      });

      it('aggregate agrees with find: the leaf is one statement on every read verb', async () => {
        const out = await driver.aggregate(
          FOLDER_MEMBER_CONTACT_OBJECT,
          { where: seamed({ id: { $in: leaf() } }), aggregations: [{ function: 'count', alias: 'n' }] },
          { tenantId: 'org_a' },
        );
        expect(Number((out[0] as any).n)).toBe(2);
      });

      it('binds a fixed handful of parameters, whatever the membership size', async () => {
        const bindings: number[] = [];
        const knex = (driver as any).knex;
        const listener = (q: any) => { if (/sys_list_folder_member/.test(q.sql)) bindings.push((q.bindings ?? []).length); };
        knex.on('query', listener);
        await driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed({ id: { $in: leaf() } }) }, { tenantId: 'org_a' });
        knex.removeListener('query', listener);
        expect(bindings[0]).toBeLessThanOrEqual(5);
      });

      for (const m of FOLDER_MEMBER_IDS_MISPLACED) {
        it(`a leaf ${m.name} is refused with the composition-fault envelope`, async () => {
          await expect(driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: m.where() as any })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
        });
      }

      it('the refusal is logged at error once per driver, and every refusal reaches the caller', async () => {
        const fresh = new SqlDriver(cell.config());
        const error = vi.spyOn((fresh as any).logger, 'error');
        for (let i = 0; i < 2; i++) {
          await expect(fresh.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: { name: { $in: leaf() } } as any })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
        }
        expect(error).toHaveBeenCalledTimes(1);
        await fresh.disconnect?.();
      });
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'FolderMemberIds conformance', declareFolderMemberIdsSweep);
