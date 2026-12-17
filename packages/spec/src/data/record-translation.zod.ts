// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0169 D1-D4] Translatable text fields: record data served in the reader's
// locale. This module declares the companion store's field list, the reserved
// row key, the entry and map shapes and the data-locale resolver. The engine
// (`@objectstack/objectql` `record-translation.ts`) is the reader and the writer
// of all of it; spec holds schemas, constants and the one pure resolver that
// reads, writes and filters share, so a row is read in the language it is
// written in.

import { z } from 'zod';
import { Field } from './field.zod';

/**
 * The engine-owned store of per-locale values of `translatable` fields
 * (ADR-0169 D2): one row per (object, record, field, locale), tenant column
 * the record's own. `managedBy: 'engine-owned'`, no data API; the engine writes
 * it raw inside the record write's unit of work (the `sys_recycle_bin` pattern).
 * Its fields are {@link RECORD_TRANSLATION_FIELDS}.
 */
export const RECORD_TRANSLATION_OBJECT = 'sys_record_translation' as const;

/**
 * The reserved row key a read carries under `translations: 'all'` and a write
 * may carry as an explicit map (ADR-0169 D3, D4). It cannot collide with a
 * field: field names are snake_case identifiers.
 */
export const RECORD_TRANSLATIONS_ROW_KEY = '$translations' as const;

/**
 * The fields of a `sys_record_translation` row (ADR-0169 D2): the one field
 * list the platform object is built from, so the object and this contract
 * cannot drift (the `RECYCLE_BIN_ENTRY_FIELDS` pattern). Every field is
 * read-only: only the engine's record-translation paths write a row.
 */
export const RECORD_TRANSLATION_FIELDS = Object.freeze({
  id: Field.text({
    label: 'ID',
    readonly: true,
    description: 'Row id.',
  }),
  object_name: Field.text({
    label: 'Object',
    required: true,
    readonly: true,
    maxLength: 255,
    description: 'The object whose record carries the translated field.',
  }),
  record_id: Field.text({
    label: 'Record ID',
    required: true,
    readonly: true,
    maxLength: 255,
    description: 'The id of the record the translation belongs to. A record id is never reused.',
  }),
  field_name: Field.text({
    label: 'Field',
    required: true,
    readonly: true,
    maxLength: 255,
    description: 'The `translatable` field the value translates.',
  }),
  locale: Field.text({
    label: 'Locale',
    required: true,
    readonly: true,
    maxLength: 35,
    description: 'A canonical BCP-47 tag in `i18n.supportedLocales` that is not the base data locale.',
  }),
  value: Field.textarea({
    label: 'Value',
    readonly: true,
    description: 'The field value in that locale.',
  }),
});

/** One `sys_record_translation` row as the engine writes it. */
export const RecordTranslationEntrySchema = z.object({
  id: z.string().min(1).optional().describe('Row id'),
  object_name: z.string().min(1).describe('The object the record belongs to'),
  record_id: z.string().min(1).describe('The record the translation belongs to'),
  field_name: z.string().min(1).describe('The translatable field'),
  locale: z.string().min(1).describe('The locale of the value'),
  value: z.string().describe('The translated value'),
}).describe('One translation of one field of one record');
export type RecordTranslationEntry = z.input<typeof RecordTranslationEntrySchema>;

/**
 * The `$translations` shape on a read (every stored locale, plus the base data
 * locale's entry equal to the column) and on a write (`null` or `''` deletes a
 * translation): `{ <field>: { <locale>: <value | null> } }` (ADR-0169 D3, D4).
 */
export const RecordTranslationsMapSchema = z.record(
  z.string(),
  z.record(z.string(), z.string().nullable()),
).describe('Per-field, per-locale values of translatable fields');
export type RecordTranslationsMap = z.infer<typeof RecordTranslationsMapSchema>;

/** The slice of a stack's `i18n` the data-locale resolver reads. */
export interface DataLocaleConfig {
  defaultLocale?: string;
  sourceLocale?: string;
  supportedLocales?: readonly string[];
}

/**
 * The stack's base data locale (ADR-0169 D2): the language the field's column
 * holds. `i18n.sourceLocale`, else `i18n.defaultLocale`; never the run-time
 * `localization` setting.
 */
export function baseDataLocale(i18n: DataLocaleConfig | undefined): string | undefined {
  return i18n?.sourceLocale ?? i18n?.defaultLocale;
}

const fold = (tag: string): string => tag.toLowerCase();
const language = (tag: string): string => fold(tag).split('-')[0];

/**
 * The data-locale resolver (ADR-0169 D3): the ONE function reads, writes and
 * the filter lowering use. Resolves a requested tag against
 * `i18n.supportedLocales`: the exact tag (case-folded), else the first
 * supported tag with the same language subtag (`uk` -> `uk-UA`). Returns the
 * canonical supported tag when a **translated** locale is meant, and
 * `undefined` when the base column is meant: the tag resolves to the base data
 * locale, to no supported locale, or is absent. A stack that supports no locale
 * besides the base resolves everything to the base (the key is inert).
 */
export function resolveDataLocale(
  requested: string | undefined,
  i18n: DataLocaleConfig | undefined,
): string | undefined {
  if (!requested || !i18n?.supportedLocales?.length) return undefined;
  const base = baseDataLocale(i18n);
  const supported = i18n.supportedLocales;
  const want = fold(requested);
  const exact = supported.find((s) => fold(s) === want);
  const hit = exact ?? supported.find((s) => language(s) === language(requested));
  if (hit === undefined) return undefined;
  if (base !== undefined && fold(hit) === fold(base)) return undefined;
  return hit;
}

/**
 * The operation-private context key the engine's own pre-write reads carry to
 * ask for BASE values (ADR-0169 D3, AC-F9): a read a write is computed from
 * must be in the write's language, or a served translation would be written
 * back into the column. The `RAW_FILE_VALUES_CONTEXT_KEY` pattern: a spec
 * constant, because the engine that honours it and the paths that send it must
 * agree on the exact string.
 */
export const RECORD_BASE_VALUES_CONTEXT_KEY = '__recordBaseValues' as const;
