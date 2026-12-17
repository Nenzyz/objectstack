// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D5] The seed half of translatable text fields. A seed record gives
 * a translatable field as a string (the column) or as a LOCALE MAP
 * `{ <locale>: string }`: the base data locale's entry fills the column, every
 * other entry is a translation. The map is authoring sugar. It is split here,
 * before anything is written, into the column value and the engine's own
 * `$translations` write key (ADR-0169 D4), so the loader writes through the
 * engine exactly as any other writer does and no second path to the store
 * exists.
 */

import {
  RECORD_TRANSLATIONS_ROW_KEY,
  baseDataLocale,
  type DataLocaleConfig,
  type RecordTranslationsMap,
} from '@objectstack/spec/data';

/** The field types a `translatable` flag is honoured on (ADR-0169 D1). */
const TRANSLATABLE_TYPES: ReadonlySet<string> = new Set(['text', 'textarea']);

/** Why a record's locale map cannot be seeded: names the field (ADR-0169 D5). */
export interface SeedTranslationRefusal {
  field: string;
  attemptedValue: unknown;
  message: string;
}

export interface SeedTranslationSplit {
  /** The record with each locale map replaced by its base entry; `$translations` carries the rest. */
  record: Record<string, unknown>;
  /** The non-base entries, `field -> locale -> value`, when the record gave any. */
  translations?: RecordTranslationsMap;
  refusal?: SeedTranslationRefusal;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** A seed file reference (`seedFile(path)`) is an object value too, and is not a locale map. */
const isFileReference = (v: Record<string, unknown>): boolean => '$file' in v || typeof v.dialect === 'string'; // a file reference or an Expression envelope

/**
 * Split the locale maps out of a resolved seed record (ADR-0169 D5). A value on
 * a translatable field that is a plain object is a locale map; any other value
 * (a string, null) is the column and untouched. A map on a field that is not
 * translatable is left alone: the engine's own type check refuses it by field
 * name, and the lint (`seed-locale-map-field-not-translatable`) refuses it at
 * authoring time.
 */
export function splitSeedTranslations(
  record: Record<string, unknown>,
  definition: { fields?: Record<string, any> } | undefined,
  i18n: DataLocaleConfig | undefined,
): SeedTranslationSplit {
  const out: Record<string, unknown> = { ...record };
  const translations: RecordTranslationsMap = {};
  const base = baseDataLocale(i18n);
  const supported = i18n?.supportedLocales ?? [];
  const canonical = (tag: string): string | undefined => supported.find((s) => s.toLowerCase() === tag.toLowerCase());

  for (const [field, def] of Object.entries(definition?.fields ?? {})) {
    if (def?.translatable !== true || !TRANSLATABLE_TYPES.has(def.type)) continue;
    const value = record[field];
    if (!isPlainObject(value) || isFileReference(value)) continue;
    const refuse = (message: string): SeedTranslationSplit => ({ record, refusal: { field, attemptedValue: value, message } });

    if (base === undefined) {
      return refuse(
        `'${field}' is given as a locale map, but the stack declares no i18n locales, so the map has no base entry to fill the column with. ` +
          `Declare i18n.defaultLocale and i18n.supportedLocales, or give '${field}' as a string.`,
      );
    }
    let baseValue: unknown;
    let hasBase = false;
    const extra: Record<string, string | null> = {};
    for (const [tag, text] of Object.entries(value)) {
      const locale = canonical(tag);
      if (locale === undefined) {
        return refuse(
          `The locale '${tag}' of '${field}' is not one of the supported locales of this stack (${supported.join(', ') || 'none declared'}).`,
        );
      }
      if (text !== null && typeof text !== 'string') {
        return refuse(`The '${locale}' value of '${field}' must be a string.`);
      }
      if (locale.toLowerCase() === base.toLowerCase()) {
        baseValue = text;
        hasBase = true;
      } else {
        extra[locale] = text as string | null;
      }
    }
    if (!hasBase) {
      return refuse(
        `The locale map of '${field}' has no '${base}' entry. The base data locale's entry fills the column, ` +
          `so a map without it would leave the column empty.`,
      );
    }
    out[field] = baseValue;
    if (Object.keys(extra).length > 0) translations[field] = extra;
  }
  return Object.keys(translations).length > 0 ? { record: out, translations } : { record: out };
}

/** The record without the engine's `$translations` write key. */
export function withoutSeedTranslations(record: Record<string, unknown>): Record<string, unknown> {
  if (!(RECORD_TRANSLATIONS_ROW_KEY in record)) return record;
  const { [RECORD_TRANSLATIONS_ROW_KEY]: _dropped, ...rest } = record;
  return rest;
}
