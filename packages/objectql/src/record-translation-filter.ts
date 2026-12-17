// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D6] The filter half of translatable text fields. A condition on a
 * translatable field matches the reader's resolved-locale value OR the base
 * column:
 *
 *   { name: { $contains: 'x' } }  ->  { $or: [ { name: { $contains: 'x' } },
 *                                              { id: { $in: <record ids of the store> } } ] }
 *
 * A negated operator is the `$not` of its positive twin (so `$ne` excludes a
 * row by either value, and the shared lowering that runs after this makes the
 * `$not` NULL-safe). Range operators and `$null` read the column only. A reader
 * who resolves to the base sees no change, and no store read is issued.
 *
 * The ids are read raw through the store's driver with the caller's driver
 * options (tenancy is the store's own tenant column), under the relation
 * filter's cap: a condition that matches more translations than the cap is
 * refused, never run over a cut-off id list. `find`, `count` and `aggregate`
 * lower through the same stage, so a count agrees with its list. `$search`
 * expands to `$icontains` over the searchable fields before this stage, so it
 * follows with no change of its own.
 */

import { RECORD_TRANSLATION_OBJECT, type DataLocaleConfig } from '@objectstack/spec/data';
import { readerDataLocale, translatableFieldNames } from './record-translation.js';
import { RELATION_FILTER_ID_CAP, SEMI_JOIN_READ_VERBS } from './relation-filter-lowering.js';
import { invalidFilterError } from './filter-comparand-shape.js';

/** Positive text operators, and the positive twin of each negated one. */
const POSITIVE_OPS: ReadonlySet<string> = new Set([
  '$eq', '$in', '$contains', '$icontains', '$startsWith', '$endsWith', '$like', '$ilike',
]);
const NEGATED_TWIN: Readonly<Record<string, string>> = { $ne: '$eq', $nin: '$in', $notContains: '$contains' };

const isPlain = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.getPrototypeOf(v) === Object.prototype;

export interface TranslatedFilterInput<W> {
  object: string;
  operation: string;
  where: W;
  schema: { fields?: Record<string, any> } | undefined;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
  driverOf: (object: string) => any;
  /** The store's driver options for this caller (tenancy). Asked only when a store read is needed. */
  optionsOf: () => unknown;
}

/** Lower the conditions on translatable fields of `where` (ADR-0169 D6). Returns `where` by reference when nothing changed. */
export async function lowerTranslatedFilters<W>(input: TranslatedFilterInput<W>): Promise<W> {
  const { where, schema } = input;
  if (where == null || !SEMI_JOIN_READ_VERBS.has(input.operation)) return where;
  const fields = new Set(translatableFieldNames(schema));
  if (fields.size === 0) return where;
  const locale = readerDataLocale(input.context, input.i18n);
  if (!locale) return where;

  const idsOf = async (field: string, op: string, value: unknown): Promise<string[]> => {
    const rows: Array<{ record_id?: unknown }> = await input.driverOf(RECORD_TRANSLATION_OBJECT).find(
      RECORD_TRANSLATION_OBJECT,
      {
        object: RECORD_TRANSLATION_OBJECT,
        where: { object_name: input.object, field_name: field, locale, value: { [op]: value } },
        fields: ['record_id'],
        limit: RELATION_FILTER_ID_CAP + 1,
      },
      input.optionsOf(),
    );
    if (rows.length > RELATION_FILTER_ID_CAP) {
      throw invalidFilterError(
        `${input.operation}('${input.object}'): the condition on the translatable field '${field}' matches more than ` +
          `${RELATION_FILTER_ID_CAP} translations in '${locale}' (the engine's cap), so the filter was NOT applied: a cut-off ` +
          `id list would silently drop matching rows. Narrow the condition.`,
      );
    }
    return rows.map((r) => r.record_id).filter((id): id is string => typeof id === 'string');
  };

  /** `column OR ids`, for one positive operator on one field. */
  const positive = async (field: string, op: string, value: unknown): Promise<Record<string, unknown>> => ({
    $or: [{ [field]: { [op]: value } }, { id: { $in: await idsOf(field, op, value) } }],
  });

  /** The replacement of one field's condition, or `undefined` when it reads the column only. */
  const replacementFor = async (field: string, cond: unknown): Promise<Record<string, unknown> | undefined> => {
    if (typeof cond === 'string') return positive(field, '$eq', cond);
    if (!isPlain(cond)) return undefined;
    const terms: Array<Record<string, unknown>> = [];
    const kept: Record<string, unknown> = {};
    for (const [op, v] of Object.entries(cond)) {
      if (POSITIVE_OPS.has(op)) terms.push(await positive(field, op, v));
      else if (op in NEGATED_TWIN) terms.push({ $not: await positive(field, NEGATED_TWIN[op]!, v) });
      else kept[op] = v;
    }
    if (terms.length === 0) return undefined;
    if (Object.keys(kept).length > 0) terms.push({ [field]: kept });
    return terms.length === 1 ? terms[0] : { $and: terms };
  };

  const walk = async (node: unknown): Promise<unknown> => {
    if (Array.isArray(node)) return node;
    if (!isPlain(node)) return node;
    let changed = false;
    const parts: unknown[] = [];
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' || key === '$or' || key === '$nor') {
        if (Array.isArray(value)) {
          const list: unknown[] = await Promise.all(value.map(walk));
          if (list.some((x, i) => x !== value[i])) changed = true;
          out[key] = list;
        } else {
          out[key] = value;
        }
      } else if (key === '$not') {
        const next = await walk(value);
        if (next !== value) changed = true;
        out[key] = next;
      } else if (fields.has(key)) {
        const replacement = await replacementFor(key, value);
        if (replacement) { parts.push(replacement); changed = true; } else out[key] = value;
      } else {
        out[key] = value;
      }
    }
    if (!changed) return node;
    if (parts.length === 0) return out;
    return Object.keys(out).length === 0 && parts.length === 1 ? parts[0] : { $and: [...(Object.keys(out).length ? [out] : []), ...parts] };
  };

  return (await walk(where)) as W;
}

/**
 * [ADR-0169 D6] The `translatedOrder` driver option for a read: the translatable
 * fields its `orderBy` names, for a reader who resolves to a translated locale,
 * sent only to a driver that declares `supports.translatedSort`. `undefined`
 * otherwise: the driver orders by the column, as every driver without the
 * capability does.
 */
export function translatedOrderOption(args: {
  orderBy: unknown;
  schema: { fields?: Record<string, any> } | undefined;
  context: { locale?: string; [k: string]: unknown } | undefined;
  i18n: DataLocaleConfig | undefined;
  driver: { readonly supports?: unknown } | undefined;
}): { locale: string; fields: string[] } | undefined {
  if (!Array.isArray(args.orderBy) || args.orderBy.length === 0) return undefined;
  const supports = args.driver?.supports as { translatedSort?: unknown } | undefined;
  if (supports?.translatedSort !== true) return undefined;
  const translatable = new Set(translatableFieldNames(args.schema));
  if (translatable.size === 0) return undefined;
  const locale = readerDataLocale(args.context, args.i18n);
  if (!locale) return undefined;
  const fields = [...new Set(
    (args.orderBy as Array<{ field?: unknown }>)
      .map((o) => o?.field)
      .filter((f): f is string => typeof f === 'string' && translatable.has(f)),
  )];
  return fields.length > 0 ? { locale, fields } : undefined;
}
