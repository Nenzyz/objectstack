// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D3] The read overlay: `find` / `findOne` serve the reader's locale
 * for a `translatable` field. AC-F1 (the locale ladder), AC-F2 (`$expand` and
 * the refused-reference name read), AC-F3 (the record title), AC-F6 (cost),
 * AC-F8 (`translations: 'all'`).
 */

import { describe, expect, it } from 'vitest';
import { ALICE, BOB, makeFixtureEngine, seedStatuses } from './__fixtures__/record-translation.testkit.js';

const names = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.id, r.name]));

describe('AC-F1: the locale ladder (ADR-0169 D3)', () => {
  it('serves uk to alice, en to bob, and the column where uk has no translation', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const uk = await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(names(uk)).toEqual({ s1: 'Не розпочато', s2: 'В роботі', s3: 'Done' });
    const en = await engine.find('lz_fixture_status', {}, { context: BOB });
    expect(names(en)).toEqual({ s1: 'To do', s2: 'In progress', s3: 'Done' });
  });

  it('reads the uk-UA translation for both uk and uk-UA, and the column for de-DE and fr', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    for (const locale of ['uk', 'uk-UA', 'uk-ua']) {
      const rows = await engine.find('lz_fixture_status', {}, { context: { userId: 'x', locale } });
      expect(names(rows).s1).toBe('Не розпочато');
    }
    for (const locale of ['de-DE', 'fr', undefined]) {
      const rows = await engine.find('lz_fixture_status', {}, { context: { userId: 'x', locale } });
      expect(names(rows).s1).toBe('To do');
    }
  });

  it('serves findOne in the reader\'s locale and a textarea field too', async () => {
    const { engine, ...stub } = await makeFixtureEngine();
    seedStatuses(stub as any);
    const one = await engine.findOne('lz_fixture_status', { where: { id: 's1' } }, { context: ALICE });
    expect(one).toMatchObject({ name: 'Не розпочато', description: 'Ще не почато', code: 'todo' });
  });

  it('leaves a stack that declares no other locale on the column (the key is inert)', async () => {
    const { engine, ...stub } = await makeFixtureEngine({ defaultLocale: 'en', supportedLocales: ['en'] });
    seedStatuses(stub as any);
    const rows = await engine.find('lz_fixture_status', {}, { context: ALICE });
    expect(names(rows).s1).toBe('To do');
  });
});
