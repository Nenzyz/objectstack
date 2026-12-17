// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0169 D1, D5] AC-S4: the lint of `translatable` and of seed locale maps.
// Each refusal is named by its rule id; the two warnings are advisory.
import { describe, expect, it } from 'vitest';

import {
  SEED_LOCALE_DATASETS_MERGEABLE,
  SEED_LOCALE_MAP_MISSING_BASE,
  SEED_LOCALE_MAP_NOT_TRANSLATABLE,
  SEED_LOCALE_MAP_UNSUPPORTED_LOCALE,
  TRANSLATABLE_FIELD_COMPUTED,
  TRANSLATABLE_FIELD_INERT,
  TRANSLATABLE_FIELD_INTERNAL,
  TRANSLATABLE_FIELD_KEY,
  TRANSLATABLE_FIELD_TYPE,
  TRANSLATABLE_FIELD_UNIQUE,
  lintTranslatableFields,
} from './lint-translatable-fields.js';
import { AUTHORING_RULES } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';

const I18N = { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA', 'de-DE'] };

const stack = (over: Record<string, unknown> = {}) => ({
  i18n: I18N,
  objects: [{
    name: 'lz_fixture_status',
    fields: {
      code: { type: 'text', unique: true },
      name: { type: 'text', translatable: true, required: true },
      description: { type: 'textarea', translatable: true },
      sort_order: { type: 'number' },
    },
  }],
  ...over,
});

const rules = (s: Record<string, unknown>) => lintTranslatableFields(s).map((f) => f.rule);
const withField = (name: string, def: Record<string, unknown>) =>
  stack({ objects: [{ name: 'lz_fixture_status', fields: { name: { type: 'text', translatable: true }, [name]: def } }] });

describe('AC-S4: translatable on a field (ADR-0169 D1)', () => {
  it('a sound declaration is clean', () => {
    expect(lintTranslatableFields(stack())).toEqual([]);
  });

  it('refuses translatable on a number, by rule and field', () => {
    const [f, ...rest] = lintTranslatableFields(withField('amount', { type: 'number', translatable: true }));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', rule: TRANSLATABLE_FIELD_TYPE, path: 'objects[0].fields.amount.translatable' });
    expect(f!.message).toContain('amount');
  });

  it('refuses translatable on a unique field', () => {
    expect(rules(withField('code', { type: 'text', unique: true, translatable: true }))).toEqual([TRANSLATABLE_FIELD_UNIQUE]);
    expect(rules(withField('code', { type: 'text', unique: 'organization', translatable: true }))).toEqual([TRANSLATABLE_FIELD_UNIQUE]);
  });

  it('refuses translatable on a seed externalId field and on an import upsertKey', () => {
    const seeded = stack({ data: [{ object: 'lz_fixture_status', externalId: 'name', records: [{ name: 'x' }] }] });
    const f = lintTranslatableFields(seeded);
    expect(f.map((x) => x.rule)).toEqual([TRANSLATABLE_FIELD_KEY]);
    expect(f[0]!.message).toContain('externalId');
    const composite = stack({ data: [{ object: 'lz_fixture_status', externalId: ['code', 'name'], records: [] }] });
    expect(rules(composite)).toEqual([TRANSLATABLE_FIELD_KEY]);
    const mapped = stack({ mappings: [{ name: 'm', targetObject: 'lz_fixture_status', mode: 'upsert', upsertKey: ['name'] }] });
    expect(lintTranslatableFields(mapped).map((x) => x.rule)).toEqual([TRANSLATABLE_FIELD_KEY]);
  });

  it('refuses translatable on a formula, a stored expression and an internal field', () => {
    expect(rules(withField('label', { type: 'text', translatable: true, formula: 'upper(name)' }))).toEqual([TRANSLATABLE_FIELD_COMPUTED]);
    expect(rules(withField('label', { type: 'text', translatable: true, expression: 'name' }))).toEqual([TRANSLATABLE_FIELD_COMPUTED]);
    expect(rules(withField('secret', { type: 'text', translatable: true, internal: true }))).toEqual([TRANSLATABLE_FIELD_INTERNAL]);
  });

  it('warns translatable-field-inert when i18n declares no locale besides the base', () => {
    for (const i18n of [undefined, { defaultLocale: 'en', supportedLocales: ['en'] }]) {
      const [f, ...rest] = lintTranslatableFields(stack({ i18n }));
      expect(rest.length).toBeGreaterThanOrEqual(0);
      expect(f).toMatchObject({ severity: 'warning', rule: TRANSLATABLE_FIELD_INERT });
    }
    expect(TRANSLATABLE_FIELD_INERT).toBe('translatable-field-inert');
  });
});

describe('AC-S4: seed locale maps (ADR-0169 D5)', () => {
  const seed = (records: unknown[], over: Record<string, unknown> = {}) =>
    stack({ data: [{ object: 'lz_fixture_status', externalId: 'code', records, ...over }] });

  it('a sound map is clean', () => {
    expect(lintTranslatableFields(seed([{ code: 'todo', name: { en: 'To do', 'uk-UA': 'Не розпочато' } }]))).toEqual([]);
  });

  it('does not take an expression envelope (cel`…`) for a locale map', () => {
    const rec = { code: 'todo', name: 'x', sort_order: { dialect: 'cel', source: 'daysFromNow(3)' } };
    expect(lintTranslatableFields(seed([rec]))).toEqual([]);
  });

  it('refuses a map on a field that is not translatable, by rule and field', () => {
    const [f, ...rest] = lintTranslatableFields(seed([{ code: 'todo', name: 'x', sort_order: { en: '1' } }]));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', rule: SEED_LOCALE_MAP_NOT_TRANSLATABLE, path: 'data[0].records[0].sort_order' });
    expect(f!.message).toContain('sort_order');
  });

  it('refuses a locale that is not in i18n.supportedLocales', () => {
    const [f, ...rest] = lintTranslatableFields(seed([{ code: 'todo', name: { en: 'To do', fr: 'A faire' } }]));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', rule: SEED_LOCALE_MAP_UNSUPPORTED_LOCALE });
    expect(f!.message).toContain("'fr'");
  });

  it('refuses a map with no base entry', () => {
    const [f, ...rest] = lintTranslatableFields(seed([{ code: 'todo', name: { 'uk-UA': 'Не розпочато' } }]));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', rule: SEED_LOCALE_MAP_MISSING_BASE });
    expect(f!.message).toContain("'en'");
  });

  it('warns seed-locale-datasets-mergeable when two locale-scoped datasets of one object give the same key', () => {
    const scoped = (locale: string, name: string) => ({ object: 'lz_fixture_status', externalId: 'code', locale: [locale], records: [{ code: 'todo', name }] });
    const s = stack({ data: [scoped('en', 'To do'), scoped('uk-UA', 'Не розпочато')] });
    const f = lintTranslatableFields(s).filter((x) => x.rule === SEED_LOCALE_DATASETS_MERGEABLE);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'warning' });
    expect(SEED_LOCALE_DATASETS_MERGEABLE).toBe('seed-locale-datasets-mergeable');
    // Different keys per locale are not mergeable.
    const disjoint = stack({ data: [scoped('en', 'To do'), { ...scoped('uk-UA', 'x'), records: [{ code: 'other', name: 'x' }] }] });
    expect(lintTranslatableFields(disjoint).filter((x) => x.rule === SEED_LOCALE_DATASETS_MERGEABLE)).toEqual([]);
  });
});

describe('wiring: one gating registry entry, every rule explained', () => {
  it('is registered, gating, on every command', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'lintTranslatableFields');
    expect(entry).toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect(entry!.commands).toEqual(['validate', 'build', 'lint']);
  });

  it('every rule id has an `os explain` entry', () => {
    for (const id of [
      TRANSLATABLE_FIELD_TYPE, TRANSLATABLE_FIELD_UNIQUE, TRANSLATABLE_FIELD_KEY, TRANSLATABLE_FIELD_COMPUTED,
      TRANSLATABLE_FIELD_INTERNAL, TRANSLATABLE_FIELD_INERT, SEED_LOCALE_MAP_NOT_TRANSLATABLE,
      SEED_LOCALE_MAP_UNSUPPORTED_LOCALE, SEED_LOCALE_MAP_MISSING_BASE, SEED_LOCALE_DATASETS_MERGEABLE,
    ]) expect(explainRule(id), id).toBeDefined();
  });
});
