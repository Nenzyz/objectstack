// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D1, D5] The lint of translatable text fields and of seed locale
 * maps. One registry rule (`lintTranslatableFields`), gating: every refusal
 * below is an error on `os validate`, `os build` and `os lint`; the two
 * warnings are advisory.
 *
 * What it refuses, each by its own rule id:
 *  - `translatable` on a field that is not `text` / `textarea`;
 *  - `translatable` on a `unique` field (a key must not vary by locale);
 *  - `translatable` on a field a seed dataset's `externalId` or an import
 *    mapping's `upsertKey` names;
 *  - `translatable` on a `formula` field or a stored `expression` (a computed
 *    value has no author per locale), and on an `internal` field;
 *  - a seed locale map on a field that is not translatable, naming a locale
 *    outside `i18n.supportedLocales`, or giving no base-locale entry.
 * What it warns about: `translatable-field-inert` (the stack declares no locale
 * besides the base, so the key changes nothing) and
 * `seed-locale-datasets-mergeable` (two locale-scoped datasets of one object
 * give the same key; one dataset with locale maps replaces them).
 */

import { baseDataLocale } from '@objectstack/spec/data';
import type { AuthoringFinding } from './authoring-rules.js';

export const TRANSLATABLE_FIELD_TYPE = 'translatable-field-type';
export const TRANSLATABLE_FIELD_UNIQUE = 'translatable-field-unique';
export const TRANSLATABLE_FIELD_KEY = 'translatable-field-key';
export const TRANSLATABLE_FIELD_COMPUTED = 'translatable-field-computed';
export const TRANSLATABLE_FIELD_INTERNAL = 'translatable-field-internal';
export const TRANSLATABLE_FIELD_INERT = 'translatable-field-inert';
export const SEED_LOCALE_MAP_NOT_TRANSLATABLE = 'seed-locale-map-not-translatable';
export const SEED_LOCALE_MAP_UNSUPPORTED_LOCALE = 'seed-locale-map-unsupported-locale';
export const SEED_LOCALE_MAP_MISSING_BASE = 'seed-locale-map-missing-base';
export const SEED_LOCALE_DATASETS_MERGEABLE = 'seed-locale-datasets-mergeable';

type AnyRec = Record<string, any>;

/** Scalar field types: an object value on one of them can only be a locale map written on the wrong field. */
const SCALAR_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'url', 'phone', 'number', 'currency', 'percent', 'boolean', 'date', 'datetime', 'time',
  'select', 'radio', 'autonumber',
]);

const isPlain = (v: unknown): v is AnyRec =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x): x is string => typeof x === 'string');

/** Object entries of a `fields` record, or of an array of named fields. */
function fieldEntries(fields: unknown): Array<[string, AnyRec]> {
  if (Array.isArray(fields)) return fields.filter((f) => typeof f?.name === 'string').map((f) => [f.name, f]);
  return isPlain(fields) ? Object.entries(fields).filter(([, d]) => isPlain(d)) as Array<[string, AnyRec]> : [];
}

export function lintTranslatableFields(stack: AnyRec): AuthoringFinding[] {
  const findings: AuthoringFinding[] = [];
  const objects: AnyRec[] = Array.isArray(stack.objects) ? stack.objects : [];
  const datasets: AnyRec[] = Array.isArray(stack.data) ? stack.data : [];
  const mappings: AnyRec[] = Array.isArray(stack.mappings) ? stack.mappings : [];
  const i18n = isPlain(stack.i18n) ? stack.i18n : undefined;
  const base = baseDataLocale(i18n as any);
  const supported: string[] = Array.isArray(i18n?.supportedLocales) ? i18n!.supportedLocales : [];
  const inert = i18n === undefined || !supported.some((l) => l.toLowerCase() !== (base ?? '').toLowerCase());

  const add = (severity: AuthoringFinding['severity'], rule: string, where: string, path: string, message: string, hint: string) =>
    findings.push({ severity, rule, where, path, message, hint });

  // The fields each seed dataset and import mapping matches on.
  const keyed = new Map<string, Array<{ by: string; path: string }>>();
  const noteKey = (object: unknown, fields: string[], by: string, path: string) => {
    if (typeof object !== 'string') return;
    for (const f of fields) (keyed.get(`${object}.${f}`) ?? keyed.set(`${object}.${f}`, []).get(`${object}.${f}`)!).push({ by, path });
  };
  datasets.forEach((d, i) => noteKey(d?.object, asList(d?.externalId), 'a seed dataset\'s `externalId`', `data[${i}].externalId`));
  mappings.forEach((m, i) => noteKey(m?.targetObject ?? m?.object, asList(m?.upsertKey), 'an import mapping\'s `upsertKey`', `mappings[${i}].upsertKey`));

  const translatableOf = new Map<string, Set<string>>();
  objects.forEach((obj, oi) => {
    if (typeof obj?.name !== 'string') return;
    const where = `object "${obj.name}"`;
    const names = new Set<string>();
    for (const [name, def] of fieldEntries(obj.fields)) {
      if (def.translatable !== true) continue;
      const path = `objects[${oi}].fields.${name}.translatable`;
      const at = `${obj.name}.${name}`;
      let refused = false;
      if (def.type !== 'text' && def.type !== 'textarea') {
        refused = true;
        add('error', TRANSLATABLE_FIELD_TYPE, where, path,
          `"${at}" is \`translatable\` but its type is '${String(def.type)}': only \`text\` and \`textarea\` fields hold translated strings`,
          `remove \`translatable\` from "${at}", or make it a text / textarea field`);
      }
      if (def.unique !== undefined && def.unique !== false) {
        refused = true;
        add('error', TRANSLATABLE_FIELD_UNIQUE, where, path,
          `"${at}" is \`translatable\` and \`unique\`: a key must not vary by locale, and uniqueness is checked on the column only`,
          `remove \`unique\` (or \`translatable\`) from "${at}"; match on a separate code field instead`);
      }
      for (const hit of keyed.get(at) ?? []) {
        refused = true;
        add('error', TRANSLATABLE_FIELD_KEY, where, hit.path,
          `"${at}" is \`translatable\` and ${hit.by} names it: a row is matched on one value, and a translated field has one per locale`,
          `match on a non-translatable field (a code) in ${hit.by}`);
      }
      if (def.formula !== undefined || def.expression !== undefined) {
        refused = true;
        add('error', TRANSLATABLE_FIELD_COMPUTED, where, path,
          `"${at}" is \`translatable\` and computed (\`formula\` / \`expression\`): a computed value has no author per locale`,
          `remove \`translatable\` from "${at}"`);
      }
      if (def.internal === true) {
        refused = true;
        add('error', TRANSLATABLE_FIELD_INTERNAL, where, path,
          `"${at}" is \`translatable\` and \`internal\`: an internal value is never served, so it has no locale to be served in`,
          `remove \`translatable\` from "${at}"`);
      }
      if (!refused) names.add(name);
      if (!refused && inert) {
        add('warning', TRANSLATABLE_FIELD_INERT, where, path,
          `"${at}" is \`translatable\`, but this stack's \`i18n\` declares no locale besides the base, so every read and write is the column`,
          'declare i18n.supportedLocales with the locales to serve, or remove `translatable`');
      }
    }
    translatableOf.set(obj.name, names);
  });

  // Seed locale maps.
  datasets.forEach((d, di) => {
    const object = d?.object;
    const names = typeof object === 'string' ? translatableOf.get(object) : undefined;
    if (!names || !Array.isArray(d?.records)) return;
    d.records.forEach((rec: AnyRec, ri: number) => {
      if (!isPlain(rec)) return;
      for (const [field, value] of Object.entries(rec)) {
        // A seed file reference and an Expression envelope (`cel`…``) are objects too, and are not locale maps.
        if (!isPlain(value) || '$file' in value || typeof value.dialect === 'string') continue;
        const path = `data[${di}].records[${ri}].${field}`;
        const where = `seed "${object}" record #${ri}`;
        const objectDeclaresField = objects.some((o) => o?.name === object && fieldEntries(o.fields).some(([n, def]) => n === field && SCALAR_TYPES.has(def.type)));
        if (!names.has(field)) {
          // A map on a scalar field that is not translatable. A `json` / object-typed field holds objects legitimately.
          if (objectDeclaresField) {
            add('error', SEED_LOCALE_MAP_NOT_TRANSLATABLE, where, path,
              `"${object}.${field}" is given as a locale map, but the field is not \`translatable\``,
              `declare \`translatable: true\` on "${object}.${field}", or give it as a string`);
          }
          continue;
        }
        let hasBase = false;
        for (const tag of Object.keys(value)) {
          const known = supported.find((s) => s.toLowerCase() === tag.toLowerCase());
          if (known === undefined) {
            add('error', SEED_LOCALE_MAP_UNSUPPORTED_LOCALE, where, path,
              `the locale map of "${object}.${field}" names '${tag}', which is not in i18n.supportedLocales (${supported.join(', ') || 'none declared'})`,
              `add '${tag}' to i18n.supportedLocales, or drop the entry`);
          } else if (base !== undefined && known.toLowerCase() === base.toLowerCase()) hasBase = true;
        }
        if (!hasBase && base !== undefined) {
          add('error', SEED_LOCALE_MAP_MISSING_BASE, where, path,
            `the locale map of "${object}.${field}" has no '${base}' entry: the base data locale's entry fills the column`,
            `add a '${base}' entry`);
        }
      }
    });
  });

  // Locale-scoped datasets of one object that give the same key.
  const byObject = new Map<string, Array<{ index: number; locales: string[]; keys: Set<string> }>>();
  datasets.forEach((d, i) => {
    if (typeof d?.object !== 'string' || !Array.isArray(d.locale) || d.locale.length === 0 || !Array.isArray(d.records)) return;
    const ext = asList(d.externalId);
    const field = ext[0] ?? 'name';
    const keys = new Set<string>(d.records.map((r: AnyRec) => r?.[field]).filter((v: unknown) => typeof v === 'string'));
    (byObject.get(d.object) ?? byObject.set(d.object, []).get(d.object)!).push({ index: i, locales: d.locale, keys });
  });
  for (const [object, list] of byObject) {
    if (!translatableOf.get(object)?.size) continue;
    for (let a = 0; a < list.length; a++) {
      const other = list.slice(a + 1).find((b) => [...list[a]!.keys].some((k) => b.keys.has(k)) && b.locales.join() !== list[a]!.locales.join());
      if (other) {
        add('warning', SEED_LOCALE_DATASETS_MERGEABLE, `seed "${object}"`, `data[${list[a]!.index}]`,
          `the datasets data[${list[a]!.index}] (${list[a]!.locales.join(', ')}) and data[${other.index}] (${other.locales.join(', ')}) of "${object}" give the same keys, one per locale`,
          'merge them into one dataset whose translatable values are locale maps ({ en: …, "uk-UA": … })');
        break;
      }
    }
  }
  return findings;
}
