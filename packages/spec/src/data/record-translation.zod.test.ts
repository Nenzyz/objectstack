// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0169 D1-D4] The spec half of translatable text fields: the field key,
// the companion store's field list, the data-locale resolver and the reserved
// `$translations` row key. Each surface is declared with its reader in the same
// slice (ADR-0049); these pins hold the spellings the engine asserts by value.

import { describe, expect, it } from 'vitest';
import {
  RECORD_TRANSLATION_FIELDS,
  RECORD_TRANSLATION_OBJECT,
  RECORD_TRANSLATIONS_ROW_KEY,
  RecordTranslationEntrySchema,
  RecordTranslationsMapSchema,
  baseDataLocale,
  resolveDataLocale,
} from './record-translation.zod';
import { FieldSchema } from './field.zod';

describe('FieldSchema.translatable (ADR-0169 D1)', () => {
  it('is an optional boolean that defaults absent', () => {
    expect(FieldSchema.parse({ type: 'text' }).translatable).toBeUndefined();
    expect(FieldSchema.parse({ type: 'text', translatable: true }).translatable).toBe(true);
  });
  it('refuses a non-boolean', () => {
    expect(FieldSchema.safeParse({ type: 'text', translatable: 'yes' }).success).toBe(false);
  });
});

describe('the companion store (ADR-0169 D2)', () => {
  it('fixes the object and its five identity fields', () => {
    expect(RECORD_TRANSLATION_OBJECT).toBe('sys_record_translation');
    expect(Object.keys(RECORD_TRANSLATION_FIELDS)).toEqual(
      expect.arrayContaining(['id', 'object_name', 'record_id', 'field_name', 'locale', 'value']),
    );
  });
  it('reserves $translations as the row key', () => {
    expect(RECORD_TRANSLATIONS_ROW_KEY).toBe('$translations');
  });
  it('shapes one entry and one write/read map', () => {
    expect(RecordTranslationEntrySchema.safeParse({
      object_name: 'o', record_id: '1', field_name: 'name', locale: 'uk-UA', value: 'x',
    }).success).toBe(true);
    expect(RecordTranslationsMapSchema.safeParse({ name: { 'uk-UA': 'x', 'de-DE': null } }).success).toBe(true);
    expect(RecordTranslationsMapSchema.safeParse({ name: 'x' }).success).toBe(false);
  });
});

describe('the data-locale resolver (ADR-0169 D3)', () => {
  const i18n = { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] };
  it('reads the base data locale as sourceLocale, else defaultLocale', () => {
    expect(baseDataLocale(i18n)).toBe('en');
    expect(baseDataLocale({ ...i18n, sourceLocale: 'de-DE' })).toBe('de-DE');
  });
  it('resolves the exact tag, case-folded', () => {
    expect(resolveDataLocale('uk-UA', i18n)).toBe('uk-UA');
    expect(resolveDataLocale('uk-ua', i18n)).toBe('uk-UA');
  });
  it('resolves a bare language to the first supported tag of that language', () => {
    expect(resolveDataLocale('uk', i18n)).toBe('uk-UA');
  });
  it('resolves the base, an unsupported tag and no tag to undefined (the column)', () => {
    expect(resolveDataLocale('en', i18n)).toBeUndefined();
    expect(resolveDataLocale('en-US', i18n)).toBeUndefined();
    expect(resolveDataLocale('fr', i18n)).toBeUndefined();
    expect(resolveDataLocale(undefined, i18n)).toBeUndefined();
    expect(resolveDataLocale('', i18n)).toBeUndefined();
  });
  it('is inert when no locale besides the base is supported', () => {
    expect(resolveDataLocale('uk-UA', { defaultLocale: 'en', supportedLocales: ['en'] })).toBeUndefined();
    expect(resolveDataLocale('uk-UA', undefined)).toBeUndefined();
  });
});
