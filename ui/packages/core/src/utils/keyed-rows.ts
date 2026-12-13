/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { getRecordDisplayName } from './record-title.js';

/**
 * Lookup-keyed stages (ADR-0160 D1): resolve a list of KEY values of a
 * referenced object (`record:path.stageKey`, `kanban.laneKey`) to that
 * organization's records, in ONE read.
 *
 * The read goes through the caller's data source, so the organization wall
 * and the reader's object and field permissions apply exactly as for any
 * lookup read; nothing here widens them. The `id` branch fetches the record's
 * CURRENT referenced row in the same read, so a record standing outside the
 * authored set is still named without a second request.
 *
 * One function serves the path and the board so the two never resolve
 * differently. Concurrent identical requests on one data source share a
 * single in-flight read; nothing is kept after it settles, so a renamed or
 * added stage row is seen on the next read.
 */
export interface KeyedRow {
  /** The referenced record's id in this organization. */
  id: string;
  /** The value of the key field. */
  key: string;
  /** The record's display name (ADR-0079 chain), the key when it has none. */
  name: string;
  /** The full record as read. */
  record: Record<string, unknown>;
}

export interface KeyedRowsRequest {
  /** The referenced object's API name. */
  object: string;
  /** The key field of the referenced object. */
  keyField: string;
  /** The key values to resolve. */
  keys: readonly string[];
  /** The id of the record's current referenced row, fetched in the same read. */
  currentId?: string | null;
  /** Extra columns the caller needs (the board's predicate rules). */
  extraFields?: readonly string[];
}

export interface KeyedRows {
  /** The rows of the listed keys, by key. A key with no record is absent. */
  byKey: Map<string, KeyedRow>;
  /** The current row (by id) when `currentId` was asked and found. */
  current?: KeyedRow;
}

type FindableDataSource = {
  find?: (object: string, params?: Record<string, unknown>) => Promise<unknown>;
  getObjectSchema?: (object: string) => Promise<unknown>;
};

const inFlight = new WeakMap<object, Map<string, Promise<KeyedRows>>>();

const idOf = (r: Record<string, unknown> | null | undefined): string | undefined => {
  const v = r?.id ?? r?._id;
  return v == null || v === '' ? undefined : String(v);
};

export function resolveKeyedRows(dataSource: unknown, req: KeyedRowsRequest): Promise<KeyedRows> {
  const ds = dataSource as FindableDataSource | null | undefined;
  if (!ds || typeof ds.find !== 'function') {
    return Promise.reject(new Error('resolveKeyedRows: the data source cannot read records'));
  }
  const cacheKey = JSON.stringify([req.object, req.keyField, req.keys, req.currentId ?? null, req.extraFields ?? []]);
  let perSource = inFlight.get(ds);
  if (!perSource) inFlight.set(ds, (perSource = new Map()));
  const shared = perSource.get(cacheKey);
  if (shared) return shared;

  const run = async (): Promise<KeyedRows> => {
    const branches: Array<Record<string, unknown>> = [];
    if (req.keys.length > 0) branches.push({ [req.keyField]: { $in: [...req.keys] } });
    if (req.currentId) branches.push({ id: req.currentId });
    const byKey = new Map<string, KeyedRow>();
    if (branches.length === 0) return { byKey };
    const [res, refSchema] = await Promise.all([
      ds.find!(req.object, {
        $filter: branches.length === 1 ? branches[0] : { $or: branches },
        $top: req.keys.length + 1,
      }),
      typeof ds.getObjectSchema === 'function'
        ? ds.getObjectSchema(req.object).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    const records: Array<Record<string, unknown>> = Array.isArray(res)
      ? res
      : ((res as { data?: Array<Record<string, unknown>> } | null)?.data ?? []);
    const wanted = new Set(req.keys);
    let current: KeyedRow | undefined;
    for (const record of records) {
      const id = idOf(record);
      if (!id) continue;
      const rawKey = record[req.keyField];
      const key = rawKey == null ? '' : String(rawKey);
      const display = refSchema ? getRecordDisplayName(refSchema as never, record as never) : undefined;
      const isFloor = display === 'Untitled' || display === `Record #${id}`;
      const name = display && !isFloor ? String(display) : (key || id);
      const row: KeyedRow = { id, key, name, record };
      if (wanted.has(key)) byKey.set(key, row);
      if (req.currentId && id === req.currentId) current = row;
    }
    return { byKey, current };
  };

  const p = run().finally(() => {
    perSource!.delete(cacheKey);
  });
  perSource.set(cacheKey, p);
  return p;
}

/** The id a reference value holds, raw (`"<id>"`) or expanded (`{ id, … }`). */
export function referenceIdOf(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value === 'object') return idOf(value as Record<string, unknown>);
  return String(value);
}
