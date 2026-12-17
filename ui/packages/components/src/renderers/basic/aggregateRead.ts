/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one aggregate read of a figure: `adapter.aggregate()` (the server's
 * `/analytics/query` COUNT/SUM/AVG/MIN/MAX … WHERE, scoped like any list read),
 * or, when the adapter has none, a client-side fold over `find()`.
 *
 * ADR-0168 D5: `element:number` and `record:metrics` read through this ONE
 * function, so a tile and a page-level number agree on envelopes, measure keys
 * and the fallback. It returns the raw measure (a number, or a date string for
 * `min`/`max` of a date field); callers coerce. A rejected read throws.
 */
export type AggregateFn = 'count' | 'sum' | 'avg' | 'min' | 'max';

export interface AggregateReadArgs {
  field?: string;
  function: AggregateFn;
  filter?: unknown;
}

const isNumeric = (v: unknown): v is number | string => v !== null && v !== '' && !Number.isNaN(Number(v));

export async function readAggregate(adapter: any, object: string, args: AggregateReadArgs): Promise<unknown> {
  if (typeof adapter?.aggregate === 'function') {
    const rows = await adapter.aggregate(object, {
      field: args.field,
      function: args.function,
      groupBy: '_all',
      filter: args.filter,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    const measureKey = args.function === 'count' ? 'count' : `${args.field ?? ''}_${args.function}`;
    return (
      row?.[measureKey] ??
      row?.[args.field ?? ''] ??
      row?.value ??
      (typeof row === 'number' ? row : null)
    );
  }
  if (typeof adapter?.find === 'function') {
    // Last-resort: pull all rows and aggregate client-side. Costly
    // but matches the chart renderer fallback path.
    const res = await adapter.find(object, args.filter ? { $filter: args.filter } : undefined);
    // `data` is the ONE rows member `QueryResult` (`@object-ui/types`)
    // declares; the bare-array arm stays because fakes at this seam
    // really do answer with a plain array (objectui#6726).
    const records: any[] = res?.data ?? (Array.isArray(res) ? res : []);
    if (args.function === 'count') return records.length;
    if (!args.field) return null;
    const raw = records.map((r) => r?.[args.field as string]).filter(isNumeric);
    const nums = raw.map(Number).filter((n) => !Number.isNaN(n));
    if (nums.length) {
      if (args.function === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (args.function === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
      if (args.function === 'min') return Math.min(...nums);
      if (args.function === 'max') return Math.max(...nums);
    }
    // A date field: min / max by instant, the raw value returned.
    if ((args.function === 'min' || args.function === 'max') && records.length) {
      const dated = records
        .map((r) => r?.[args.field as string])
        .filter((v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))) as string[];
      if (dated.length) {
        return dated.reduce((a, b) => ((Date.parse(b) < Date.parse(a)) === (args.function === 'min') ? b : a));
      }
    }
  }
  return null;
}
