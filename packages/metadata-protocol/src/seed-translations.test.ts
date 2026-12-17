// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0169 D5] The pure split of a seed record's locale maps. The loader's
// behaviour over a real engine (one row, translations, ignore replays) is
// pinned in `packages/objectql/src/record-translation-seed.test.ts`.
import { describe, expect, it } from 'vitest';
import { splitSeedTranslations, withoutSeedTranslations } from './seed-translations.js';

const I18N = { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] };
const DEF = { fields: { code: { type: 'text' }, name: { type: 'text', translatable: true }, note: { type: 'json', translatable: false } } };

describe('splitSeedTranslations (ADR-0169 D5)', () => {
  it('fills the column from the base entry and keeps the rest as translations', () => {
    const { record, translations, refusal } = splitSeedTranslations({ code: 'a', name: { en: 'A', 'uk-UA': 'А', 'de-DE': 'Ah' } }, DEF, I18N);
    expect(refusal).toBeUndefined();
    expect(record).toEqual({ code: 'a', name: 'A' });
    expect(translations).toEqual({ name: { 'uk-UA': 'А', 'de-DE': 'Ah' } });
  });

  it('canonicalises a tag by case', () => {
    expect(splitSeedTranslations({ name: { EN: 'A', 'UK-ua': 'А' } }, DEF, I18N).translations).toEqual({ name: { 'uk-UA': 'А' } });
  });

  it('leaves strings, nulls and non-translatable object values alone', () => {
    const rec = { code: 'a', name: 'A', note: { en: 'x' } };
    expect(splitSeedTranslations(rec, DEF, I18N)).toEqual({ record: rec });
  });

  it('does not take an Expression envelope for a locale map', () => {
    const rec = { name: { dialect: 'cel', source: 'x' } };
    expect(splitSeedTranslations(rec, DEF, I18N)).toEqual({ record: rec });
  });

  it('refuses an unsupported locale and a map without the base entry, naming the field', () => {
    expect(splitSeedTranslations({ name: { en: 'A', fr: 'A' } }, DEF, I18N).refusal).toMatchObject({ field: 'name', message: expect.stringContaining("'fr'") });
    expect(splitSeedTranslations({ name: { 'uk-UA': 'А' } }, DEF, I18N).refusal).toMatchObject({ field: 'name', message: expect.stringContaining("'en'") });
  });

  it('refuses a map when the stack declares no locales', () => {
    expect(splitSeedTranslations({ name: { en: 'A' } }, DEF, undefined).refusal?.field).toBe('name');
  });

  it('withoutSeedTranslations drops only the reserved key', () => {
    expect(withoutSeedTranslations({ a: 1, $translations: { name: {} } })).toEqual({ a: 1 });
    const r = { a: 1 };
    expect(withoutSeedTranslations(r)).toBe(r);
  });
});
