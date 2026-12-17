// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D6] AC-S3 (sort), the engine half: an `orderBy` on a translatable
 * field reaches a driver that declares `supports.translatedSort` with
 * `options.translatedOrder`; a driver without the capability gets none and
 * orders by the column. The statement itself is `driver-sql`'s
 * (`record-translation-sort.test.ts` there, SQLite and PostgreSQL).
 */

import { describe, expect, it } from 'vitest';
import { ALICE, BOB, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

async function fixture(translatedSort: boolean) {
  const f = await makeFixtureEngine();
  seedStatuses(f as any);
  (f.driver as any).supports = translatedSort ? { translatedSort: true } : {};
  const seen: any[] = [];
  const find = f.driver.find.bind(f.driver);
  f.driver.find = async (o: string, ast: any, options: any) => { if (o === 'lz_fixture_status') seen.push({ ast, options }); return find(o, ast, options); };
  return { ...f, seen };
}

describe('AC-S3: translated sort, the engine half (ADR-0169 D6)', () => {
  it('sends translatedOrder to a driver that declares translatedSort', async () => {
    const { engine, seen } = await fixture(true);
    await engine.find('lz_fixture_status', { orderBy: [{ field: 'name', order: 'asc' }] } as any, { context: ALICE });
    expect(seen[0].options.translatedOrder).toEqual({ locale: 'uk-UA', fields: ['name'] });
  });

  it('sends none to a driver without the capability: the column orders', async () => {
    const { engine, seen } = await fixture(false);
    await engine.find('lz_fixture_status', { orderBy: [{ field: 'name', order: 'asc' }] } as any, { context: ALICE });
    expect(seen[0].options?.translatedOrder).toBeUndefined();
  });

  it('sends none for a reader who resolves to the base, for an order on another field, and for no order', async () => {
    const { engine, seen } = await fixture(true);
    await engine.find('lz_fixture_status', { orderBy: [{ field: 'name', order: 'asc' }] } as any, { context: BOB });
    await engine.find('lz_fixture_status', { orderBy: [{ field: 'sort_order', order: 'asc' }] } as any, { context: ALICE });
    await engine.find('lz_fixture_status', {}, { context: ALICE });
    for (const s of seen) expect(s.options?.translatedOrder).toBeUndefined();
  });

  it('names only the translatable fields the order names', async () => {
    const { engine, seen } = await fixture(true);
    await engine.find('lz_fixture_status', { orderBy: [{ field: 'sort_order', order: 'asc' }, { field: 'description', order: 'desc' }] } as any, { context: ALICE });
    expect(seen[0].options.translatedOrder.fields).toEqual(['description']);
  });
});
