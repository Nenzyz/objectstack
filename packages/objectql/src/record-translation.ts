// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D3] The read half of translatable text fields: the overlay that
 * `find` / `findOne` apply to the rows the driver returned, so every surface
 * that reads through them (`$expand`, the refused-reference name read, record
 * titles, `record:path` labels, kanban lanes, pickers) serves the reader's
 * locale with no change of its own.
 *
 * The store is `sys_record_translation` (ADR-0169 D2), read raw through its
 * driver, never through `engine.find`: it has no data API, no permission of its
 * own and no hook. A translation is readable exactly when the field is, so the
 * overlay touches only a field the rows already carry (field-level security has
 * removed the others), and a translation belongs to its record's tenant, so a
 * row matches only the translations that carry its own organization.
 */

import {
  RECORD_BASE_VALUES_CONTEXT_KEY,
  RECORD_TRANSLATIONS_ROW_KEY,
  RECORD_TRANSLATION_OBJECT,
  baseDataLocale,
  resolveDataLocale,
  type DataLocaleConfig,
  type RecordTranslationsMap,
} from '@objectstack/spec/data';
import { ValidationError } from './validation/record-validator.js';

/** Record ids per store read or removal (the engine's own batch size for id lists). */
export const TRANSLATION_ID_BATCH = 500;

/** The field types a `translatable` flag is honoured on (ADR-0169 D1). */
const TRANSLATABLE_TYPES: ReadonlySet<string> = new Set(['text', 'textarea']);

/** Names of the object's translatable fields, in declaration order. */
export function translatableFieldNames(schema: { fields?: Record<string, any> } | undefined): string[] {
  const out: string[] = [];
  for (const [name, def] of Object.entries(schema?.fields ?? {})) {
    if (def?.translatable === true && TRANSLATABLE_TYPES.has(def.type)) out.push(name);
  }
  return out;
}

/** The locale the context's reader is served: a translated locale, or `undefined` for the base column. */
export function readerDataLocale(
  context: { locale?: string; [k: string]: unknown } | undefined,
  i18n: DataLocaleConfig | undefined,
): string | undefined {
  if (context?.[RECORD_BASE_VALUES_CONTEXT_KEY] === true) return undefined;
  return resolveDataLocale(context?.locale, i18n);
}

/** The locales a translation can be stored under: supported, minus the base data locale. */
export function translatedLocales(i18n: DataLocaleConfig | undefined): string[] {
  const base = baseDataLocale(i18n)?.toLowerCase();
  return (i18n?.supportedLocales ?? []).filter((l) => l.toLowerCase() !== base);
}

/**
 * The columns the overlay needs beyond an explicit projection (ADR-0169 D2, D3): the
 * record id, and the tenant column of a tenant-scoped object (a translation matches
 * only its record's organization). Empty when the projection names no translatable field.
 */
export function projectionOverlayColumns(schema: { fields?: Record<string, any> } | undefined, fields: unknown): string[] {
  if (!Array.isArray(fields) || fields.length === 0) return [];
  if (!translatableFieldNames(schema).some((f) => fields.includes(f))) return [];
  const extra: string[] = [];
  if (!fields.includes('id')) extra.push('id');
  if (schema?.fields?.organization_id && !fields.includes('organization_id')) extra.push('organization_id');
  return extra;
}

interface OverlayInput {
  /** The store's driver. Asked only when a store read is needed. */
  driverOf: (object: string) => any;
  object: string;
  schema: { fields?: Record<string, any> } | undefined;
  rows: Array<Record<string, any>>;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
  /** `'all'`: attach `$translations` (D3, AC-F8). */
  translations?: 'all';
  /** The record read's own driver options: the store read is scoped to the tenant the record read is (D2). */
  driverOptions?: unknown;
}

/**
 * Overlay translations on `rows`, in place (ADR-0169 D3). One batched store read
 * per call; none when the object has no translatable field in the rows, or the
 * reader resolves to the base column (AC-F6).
 */
export async function overlayRecordTranslations(input: OverlayInput): Promise<void> {
  const { rows, schema, i18n } = input;
  if (rows.length === 0) return;
  const fields = translatableFieldNames(schema).filter((f) => rows.some((r) => f in r));
  if (fields.length === 0) return;
  const all = input.translations === 'all';
  const locale = readerDataLocale(input.context, i18n);
  const locales = all ? translatedLocales(i18n) : locale ? [locale] : [];
  if (locales.length === 0) {
    if (all) for (const row of rows) row[RECORD_TRANSLATIONS_ROW_KEY] = baseOnlyMap(row, fields, i18n);
    return;
  }
  const ids = rows.map((r) => r.id).filter((id) => id !== undefined && id !== null);
  if (ids.length === 0) return;
  // [ADR-0169 D3] Batched: one `$in` never outgrows a driver's bind-parameter limit
  // (SQLite 32,766; SQL Server 2,100), as the engine's other id reads are.
  const stored: Array<Record<string, any>> = [];
  for (let i = 0; i < ids.length; i += TRANSLATION_ID_BATCH) {
    stored.push(...(await input.driverOf(RECORD_TRANSLATION_OBJECT).find(
      RECORD_TRANSLATION_OBJECT,
      {
        object: RECORD_TRANSLATION_OBJECT,
        where: {
          object_name: input.object,
          field_name: { $in: fields },
          locale: { $in: locales },
          record_id: { $in: ids.slice(i, i + TRANSLATION_ID_BATCH) },
        },
      },
      input.driverOptions,
    )));
  }
  // [ADR-0169 D2] A translation is its record's tenant's. The store read above
  // carries the record read's own driver options, so a tenant-scoped driver
  // already returns this tenant's rows; a row that names its organization also
  // takes only the entries that name the same one.
  const byKey = new Map<string, Array<Record<string, any>>>();
  for (const t of stored) {
    const k = `${t.record_id}|${t.field_name}|${t.locale}`;
    const list = byKey.get(k);
    if (list) list.push(t); else byKey.set(k, [t]);
  }
  const valueOf = (row: Record<string, any>, field: string, loc: string): string | undefined => {
    const list = byKey.get(`${row.id}|${field}|${loc}`);
    if (!list) return undefined;
    // [ADR-0169 D2] A translation belongs to its record's organization and only to it: a row
    // carries its organization (the overlay widens a projection that omits the column), and a
    // row with none (a deployment-level record, or an object with no tenant column) takes only
    // an entry stamped with none. Never the first of whatever the store read returned.
    const own = row.organization_id ?? null;
    return list.find((t) => (t.organization_id ?? null) === own)?.value;
  };
  for (const row of rows) {
    if (all) {
      const map: RecordTranslationsMap = baseOnlyMap(row, fields, i18n);
      for (const f of fields) for (const loc of locales) {
        const v = valueOf(row, f, loc);
        if (v !== undefined && map[f]) map[f][loc] = v;
      }
      row[RECORD_TRANSLATIONS_ROW_KEY] = map;
    }
    if (!locale) continue;
    for (const f of fields) {
      const v = valueOf(row, f, locale);
      if (typeof v === 'string' && f in row) row[f] = v;
    }
  }
}

/** `{ field: { <base locale>: <column> } }`: the base entry of the all-locales shape (ADR-0169 D3). */
function baseOnlyMap(row: Record<string, any>, fields: string[], i18n: DataLocaleConfig | undefined): RecordTranslationsMap {
  const base = baseDataLocale(i18n) ?? 'und';
  const map: RecordTranslationsMap = {};
  for (const f of fields) if (f in row) map[f] = { [base]: row[f] ?? null };
  return map;
}

// ---------------------------------------------------------------------------
// [ADR-0169 D4] The write half: the writer's locale picks the target.
// ---------------------------------------------------------------------------


/** One translation a write sets (`value` `null`: delete it). */
export interface TranslationWrite {
  field: string;
  locale: string;
  value: string | null;
}

const refuse = (field: string, message: string): never => {
  throw new ValidationError([{ field, code: 'invalid_value', message }]);
};

/**
 * Take the reserved `$translations` key out of a write payload (ADR-0169 D4).
 * Returns the payload without it and the map as sent. The key is the engine's:
 * it never reaches the driver, a validator or a hook as a column.
 */
export function extractTranslationsMap(data: unknown): { data: any; map?: RecordTranslationsMap } {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !(RECORD_TRANSLATIONS_ROW_KEY in (data as object))) {
    return { data };
  }
  const { [RECORD_TRANSLATIONS_ROW_KEY]: map, ...rest } = data as Record<string, any>;
  if (map === undefined || map === null) return { data: rest };
  if (typeof map !== 'object' || Array.isArray(map)) {
    return refuse(RECORD_TRANSLATIONS_ROW_KEY, `'${RECORD_TRANSLATIONS_ROW_KEY}' must be a map of field to locale to value`);
  }
  return { data: rest, map: map as RecordTranslationsMap };
}

interface PlanInput {
  object: string;
  schema: { fields?: Record<string, any> } | undefined;
  /** The column payload (without `$translations`). */
  data: Record<string, any>;
  /** The explicit map, when one was sent. */
  map?: RecordTranslationsMap;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
  operation: 'insert' | 'update';
  /** The stored row before an update (base values): decides "column empty". */
  prior?: Record<string, any> | null;
}

/**
 * Decide, per translatable field the write names, where its value goes
 * (ADR-0169 D4). Returns the column payload (a field redirected to a
 * translation is removed from it) and the translation writes.
 *
 *  - string, writer in the base locale (or no / unsupported locale): the column;
 *  - string, writer in a translated locale: on update the translation, plus the
 *    column when the stored column is empty; on insert both;
 *  - `$translations`: each locale's entry; the base data locale's entry writes
 *    the column; `null` / `''` deletes a translation.
 */
export function planTranslationWrites(input: PlanInput): { data: Record<string, any>; writes: TranslationWrite[] } {
  const { schema, i18n, map } = input;
  const fields = new Set(translatableFieldNames(schema));
  const data: Record<string, any> = { ...input.data };
  const writes: TranslationWrite[] = [];
  const base = baseDataLocale(i18n);
  const supported = i18n?.supportedLocales ?? [];
  const baseSetByMap = new Set<string>();
  const canonical = (tag: string): string | undefined => supported.find((s) => s.toLowerCase() === tag.toLowerCase());

  if (map) {
    for (const [field, byLocale] of Object.entries(map)) {
      if (!fields.has(field)) refuse(field, `'${field}' on '${input.object}' is not a translatable field, so it has no translations`);
      if (!byLocale || typeof byLocale !== 'object' || Array.isArray(byLocale)) {
        refuse(field, `The translations of '${field}' must be a map of locale to value`);
      }
      for (const [tag, raw] of Object.entries(byLocale)) {
        const locale = canonical(tag);
        if (locale === undefined) {
          refuse(field, `The locale '${tag}' is not one of the supported locales of this stack (${supported.join(', ') || 'none declared'}); '${field}' cannot be translated into it`);
        }
        if (raw !== null && typeof raw !== 'string') refuse(field, `The '${locale}' value of '${field}' must be a string or null`);
        const value = raw === '' ? null : raw;
        if (base !== undefined && locale!.toLowerCase() === base.toLowerCase()) {
          // The base data locale's entry is the column.
          if (field in data && data[field] !== value) {
            refuse(field, `'${field}' was given both as a value (${JSON.stringify(data[field])}) and as the '${locale}' entry of ${RECORD_TRANSLATIONS_ROW_KEY} (${JSON.stringify(value)}); send one`);
          }
          data[field] = value;
          baseSetByMap.add(field);
        } else {
          writes.push({ field, locale: locale!, value });
        }
      }
    }
  }

  // A plain string value from a writer in a translated locale.
  const locale = readerDataLocale(input.context, i18n);
  if (locale) {
    for (const field of fields) {
      if (!(field in input.data)) continue; // not named by the payload
      if (baseSetByMap.has(field)) continue; // settled by the map's base entry
      const value = input.data[field];
      if (typeof value !== 'string') continue;
      const stored = input.prior?.[field];
      const columnEmpty = stored === null || stored === undefined || stored === '';
      if (input.operation === 'update' && !columnEmpty) delete data[field];
      writes.push({ field, locale, value: value === '' ? null : value });
    }
  }
  return { data, writes };
}

/**
 * Persist translation writes raw through the store's driver (ADR-0169 D2),
 * with the record's own driver options so they ride the record write's unit of
 * work. A write replaces the existing (record, field, locale) row; a `null`
 * deletes it.
 */
export async function persistTranslationWrites(args: {
  driverOf: (object: string) => any;
  object: string;
  recordId: unknown;
  organizationId: unknown;
  writes: TranslationWrite[];
  driverOptions?: unknown;
}): Promise<void> {
  if (args.writes.length === 0 || args.recordId === undefined || args.recordId === null) return;
  const driver = args.driverOf(RECORD_TRANSLATION_OBJECT);
  const org = args.organizationId ?? null;
  for (const w of args.writes) {
    const where: Record<string, unknown> = {
      object_name: args.object, record_id: String(args.recordId), field_name: w.field, locale: w.locale,
      organization_id: org,
    };
    const existing = await driver.find(RECORD_TRANSLATION_OBJECT, { object: RECORD_TRANSLATION_OBJECT, where }, args.driverOptions);
    const hit = Array.isArray(existing) ? existing[0] : undefined;
    if (w.value === null) {
      if (hit) await driver.delete(RECORD_TRANSLATION_OBJECT, hit.id, args.driverOptions);
    } else if (hit) {
      await driver.update(RECORD_TRANSLATION_OBJECT, hit.id, { value: w.value }, args.driverOptions);
    } else {
      await driver.create(RECORD_TRANSLATION_OBJECT, { ...where, value: w.value }, args.driverOptions);
    }
  }
}

/**
 * The view a stored `expression` is computed over on an update (ADR-0169 D3,
 * AC-F9): the stored row with the patch laid over it, except that a translatable
 * field the write redirects to a translation keeps its stored (base) value. A
 * computed column is a column: it must not take a translated string from the
 * writer's language.
 */
export function storedExpressionView(args: {
  patch: Record<string, any>;
  prior: Record<string, any> | null | undefined;
  object: string;
  schema: { fields?: Record<string, any> } | undefined;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
}): Record<string, any> {
  const view = { ...(args.prior ?? {}), ...args.patch };
  if (!readerDataLocale(args.context, args.i18n) || translatableFieldNames(args.schema).length === 0) return view;
  const plan = planTranslationWrites({
    object: args.object, schema: args.schema, data: args.patch, context: args.context,
    i18n: args.i18n, operation: 'update', prior: args.prior,
  });
  for (const field of Object.keys(args.patch)) {
    if (!(field in plan.data) && args.prior && field in args.prior) view[field] = args.prior[field];
  }
  return view;
}

/**
 * Cut `$translations` back to what the caller may read (ADR-0169 D2, AC-F5).
 * Field-level security removes a field from a result AFTER the engine's read
 * (the security middleware masks on the way out), and the overlay ran before
 * it, so the all-locales map is pruned here, on the answer: an entry stays only
 * for a field the row still carries and that declares no masking rule (a
 * masked value's translations would be unmasked values).
 */
export function pruneTranslationsToReadable(
  rows: unknown,
  schema: { fields?: Record<string, any> } | undefined,
): void {
  const list = Array.isArray(rows) ? rows : rows && typeof rows === 'object' ? [rows] : [];
  for (const row of list as Array<Record<string, any>>) {
    const map = row?.[RECORD_TRANSLATIONS_ROW_KEY];
    if (!map || typeof map !== 'object') continue;
    for (const field of Object.keys(map)) {
      if (!(field in row) || schema?.fields?.[field]?.maskingRule != null) delete map[field];
    }
  }
}

/**
 * Remove every translation of the given records of `object` (ADR-0169 D2): a
 * record's translations are deleted with it, in the delete's own unit of work.
 * Raw through the store's driver, with the record write's own driver options.
 */
export async function removeRecordTranslations(args: {
  driverOf: (object: string) => any;
  object: string;
  recordIds: ReadonlyArray<unknown>;
  driverOptions?: unknown;
}): Promise<void> {
  const ids = args.recordIds.filter((id) => id !== undefined && id !== null).map(String);
  if (ids.length === 0) return;
  const driver = args.driverOf(RECORD_TRANSLATION_OBJECT);
  for (let i = 0; i < ids.length; i += TRANSLATION_ID_BATCH) {
    const batch = ids.slice(i, i + TRANSLATION_ID_BATCH);
    const where = { object_name: args.object, record_id: batch.length === 1 ? batch[0] : { $in: batch } };
    if (typeof driver.deleteMany === 'function') {
      await driver.deleteMany(RECORD_TRANSLATION_OBJECT, { object: RECORD_TRANSLATION_OBJECT, where }, args.driverOptions);
      continue;
    }
    const rows = (await driver.find(RECORD_TRANSLATION_OBJECT, { object: RECORD_TRANSLATION_OBJECT, where }, args.driverOptions)) ?? [];
    for (const row of rows as Array<{ id: unknown }>) await driver.delete(RECORD_TRANSLATION_OBJECT, row.id, args.driverOptions);
  }
}

/**
 * A predicate (multi-row) update has no single record to translate (ADR-0169
 * D4): from a writer in a translated locale, naming a translatable field would
 * write that locale's text into the base column of every matched row, and an
 * explicit `$translations` map names no record. Both are refused, by name.
 */
export function refusePredicateTranslationWrite(args: {
  object: string;
  schema: { fields?: Record<string, any> } | undefined;
  data: unknown;
  map: RecordTranslationsMap | undefined;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
}): void {
  const hint = 'update the record by id, or write the column as a writer in the base locale';
  if (args.map) {
    refuse(RECORD_TRANSLATIONS_ROW_KEY, `'${RECORD_TRANSLATIONS_ROW_KEY}' cannot ride a predicate update of '${args.object}': it names no single record; ${hint}`);
  }
  if (!readerDataLocale(args.context, args.i18n) || !args.data || typeof args.data !== 'object') return;
  for (const field of translatableFieldNames(args.schema)) {
    if (field in (args.data as Record<string, unknown>)) {
      refuse(field, `'${field}' on '${args.object}' is translatable and the writer reads another locale than the base: a predicate update would write that locale's text into the column of every matched row; ${hint}`);
    }
  }
}
