// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D6] AC-S3 (filter and search): a condition on a translatable field
 * matches the reader's locale value OR the base column; `$ne` excludes by
 * either; `count` equals the list. Sort is the driver's (`record-translation-sort.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { ALICE, BOB, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

const names = (rows: any[]) => rows.map((r) => r.code).sort();

async function fixture() {
  const f = await makeFixtureEngine();
  seedStatuses(f as any); // s1 To do / Не розпочато, s2 In progress / В роботі, s3 Done (no uk)
  return f;
}

describe('AC-S3: filters on a translatable field (ADR-0169 D6)', () => {
  it('$contains finds a row by its uk value and by its en value, as alice', async () => {
    const { engine } = await fixture();
    const byUk = await engine.find('lz_fixture_status', { where: { name: { $contains: 'розпоч' } } }, { context: ALICE });
    expect(names(byUk)).toEqual(['todo']);
    const byEn = await engine.find('lz_fixture_status', { where: { name: { $contains: 'To do' } } }, { context: ALICE });
    expect(names(byEn)).toEqual(['todo']);
    // The row is served in her language even when found by the base value.
    expect(byEn[0].name).toBe('Не розпочато');
  });

  it('an en reader finds only by the column, never by a uk value', async () => {
    const { engine } = await fixture();
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $contains: 'розпоч' } } }, { context: BOB }))).toEqual([]);
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $contains: 'progress' } } }, { context: BOB }))).toEqual(['doing']);
  });

  it('bare equality and $in match either value', async () => {
    const { engine } = await fixture();
    expect(names(await engine.find('lz_fixture_status', { where: { name: 'В роботі' } }, { context: ALICE }))).toEqual(['doing']);
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $in: ['Done', 'Не розпочато'] } } }, { context: ALICE }))).toEqual(['done', 'todo']);
  });

  it('$ne and $nin exclude by either value', async () => {
    const { engine } = await fixture();
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $ne: 'Не розпочато' } } }, { context: ALICE }))).toEqual(['doing', 'done']);
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $ne: 'To do' } } }, { context: ALICE }))).toEqual(['doing', 'done']);
    expect(names(await engine.find('lz_fixture_status', { where: { name: { $nin: ['To do', 'Done'] } } }, { context: ALICE }))).toEqual(['doing']);
  });

  it('$search expands to $contains and so follows', async () => {
    const { engine } = await fixture();
    const rows = await engine.find('lz_fixture_status', { search: 'роботі' } as any, { context: ALICE });
    expect(names(rows)).toEqual(['doing']);
    const byBase = await engine.find('lz_fixture_status', { search: 'In prog' } as any, { context: ALICE });
    expect(names(byBase)).toEqual(['doing']);
  });

  it('count equals the list', async () => {
    const { engine } = await fixture();
    const where = { name: { $contains: 'о' } };
    const list = await engine.find('lz_fixture_status', { where }, { context: ALICE });
    const count = await engine.count('lz_fixture_status', { where } as any, { context: ALICE } as any);
    expect(count).toBe(list.length);
    expect(list.length).toBeGreaterThan(0);
  });

  it('keeps other conditions and nested logic around the translated one', async () => {
    const { engine } = await fixture();
    const rows = await engine.find('lz_fixture_status', {
      where: { $or: [{ name: { $contains: 'роботі' } }, { code: 'done' }], sort_order: { $gte: 2 } },
    }, { context: ALICE });
    expect(names(rows)).toEqual(['doing', 'done']);
  });

  it('a reader who resolves to the base sees the filter unchanged and issues no store read', async () => {
    const { engine, reads } = await fixture();
    reads.length = 0;
    await engine.find('lz_fixture_status', { where: { name: { $contains: 'To' } } }, { context: BOB });
    expect(reads.filter((r) => r.object === 'sys_record_translation')).toHaveLength(0);
  });

  it('range and $null read the column only', async () => {
    const { engine, reads } = await fixture();
    reads.length = 0;
    await engine.find('lz_fixture_status', { where: { name: { $null: false } } }, { context: ALICE });
    expect(reads.filter((r) => r.object === 'sys_record_translation' && r.where?.value)).toHaveLength(0);
  });

  it('an object with no translatable field is lowered as before', async () => {
    const { engine, reads } = await fixture();
    reads.length = 0;
    await engine.find('lz_fixture_task', { where: { title: { $contains: 'ADR' } } }, { context: ALICE });
    expect(reads.filter((r) => r.object === 'sys_record_translation')).toHaveLength(0);
  });
});
