/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0168 D1b — one-hop reference paths (`<reference>.<field>`) in
 * `record:details`.
 *
 * The page record is read with every reference the reader may read expanded
 * (`RecordDetailView`'s page read), so the value of `customer.web` is already on
 * the page: this module reads it, and decides when the reader may NOT have it.
 * A refused value is a distinct state — never the empty-value glyph, never the
 * stored id — so an empty value and a refused one stay distinguishable.
 */

import * as React from 'react';

/** Reference field types a path may start from (single-value only). */
const REFERENCE_TYPES = new Set(['lookup', 'master_detail', 'user']);

/** The object a `user` field points at when it names no `reference`. */
const USER_OBJECT = 'sys_user';

export interface ReferencePath {
  /** The single-value reference field on the bound object. */
  reference: string;
  /** The field on the reference's target object. */
  field: string;
}

/**
 * Split a field name into its one-hop path, or `null` when it is a plain field
 * name. Exactly one dot with a non-empty segment on each side; a longer path
 * (two or more hops) is not a path this renderer reads — the lint refuses it by
 * name, and the renderer does not tolerate it (Prime Directive #12).
 */
export function parseReferencePath(name: unknown): ReferencePath | null {
  if (typeof name !== 'string') return null;
  const parts = name.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { reference: parts[0], field: parts[1] };
}

/** True when the item is a `record:details` entry OBJECT (ADR-0168 D1). */
export function isFieldEntryObject(item: unknown): item is { field: string } & Record<string, unknown> {
  return !!item && typeof item === 'object' && typeof (item as { field?: unknown }).field === 'string';
}

type ObjectFields = Record<string, any> | undefined;

/** The target object of a single-value reference field, or `null` when it is no such field. */
export function referenceTargetOf(def: any): string | null {
  if (!def || typeof def !== 'object') return null;
  if (!REFERENCE_TYPES.has(def.type) || def.multiple === true) return null;
  if (typeof def.reference === 'string' && def.reference) return def.reference;
  return def.type === 'user' ? USER_OBJECT : null;
}

/**
 * Every target object a section list's reference paths read — the schemas the
 * renderer needs to type and caption each path cell.
 */
export function collectPathTargets(
  sections: ReadonlyArray<{ fields?: ReadonlyArray<unknown> } | null | undefined> | undefined,
  objectFields: ObjectFields,
): string[] {
  const out = new Set<string>();
  for (const section of sections ?? []) {
    for (const item of section?.fields ?? []) {
      const name = isFieldEntryObject(item) ? item.field : item;
      const path = parseReferencePath(name);
      if (!path) continue;
      const target = referenceTargetOf(objectFields?.[path.reference]);
      if (target) out.add(target);
    }
  }
  return [...out].sort();
}

const schemaCache = new WeakMap<object, Map<string, Promise<any>>>();

/** One read per (data source, object): the record page draws many cells off one schema. */
function readTargetSchema(dataSource: any, name: string): Promise<any> {
  let perSource = schemaCache.get(dataSource);
  if (!perSource) {
    perSource = new Map();
    schemaCache.set(dataSource, perSource);
  }
  let read = perSource.get(name);
  if (!read) {
    read = Promise.resolve(dataSource.getObjectSchema(name)).catch(() => null);
    perSource.set(name, read);
  }
  return read;
}

/**
 * The schemas of the objects a block's reference paths point at, read through
 * the page's data source. Best-effort, like every other schema read on this
 * page: until one arrives the cell types itself from the raw value.
 */
export function useReferenceTargetSchemas(
  dataSource: any,
  names: readonly string[],
): Record<string, any> {
  const [schemas, setSchemas] = React.useState<Record<string, any>>({});
  const key = names.join('|');
  React.useEffect(() => {
    if (!dataSource || typeof dataSource.getObjectSchema !== 'function' || names.length === 0) return;
    let alive = true;
    void Promise.all(names.map(async (n) => [n, await readTargetSchema(dataSource, n)] as const)).then((entries) => {
      if (alive) setSchemas(Object.fromEntries(entries.filter(([, schema]) => schema != null)));
    });
    return () => {
      alive = false;
    };
    // `names` is represented by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, key]);
  return schemas;
}

/** The slice of the permission context a path read consults. */
export interface PathPermissions {
  can(object: string, action: 'read'): boolean;
  checkField(object: string, field: string, action: 'read'): boolean;
}

export type ReferencePathRead =
  | { status: 'ok'; value: unknown; targetObject: string; targetField: string }
  | { status: 'empty'; targetObject: string; targetField: string }
  | { status: 'refused'; targetObject: string; targetField: string }
  | { status: 'invalid' };

/**
 * Read one path cell from the page record, under the reader's permissions.
 *
 * - the reference field, the target object or the target field is denied → refused;
 * - the reference is SET but arrived unexpanded (a bare id: the read could not
 *   resolve the row) → refused, and the id is never drawn;
 * - the reference is empty → empty (the ordinary empty-value glyph);
 * - the first segment is not a single-value reference of the bound object →
 *   invalid (the lint names it at authoring time).
 */
export function readReferencePath(args: {
  path: ReferencePath;
  record: Record<string, unknown> | null | undefined;
  objectName: string;
  objectFields: ObjectFields;
  perms: PathPermissions;
}): ReferencePathRead {
  const { path, record, objectName, objectFields, perms } = args;
  const targetObject = referenceTargetOf(objectFields?.[path.reference]);
  if (!targetObject) return { status: 'invalid' };
  const base = { targetObject, targetField: path.field };
  if (objectName && !perms.checkField(objectName, path.reference, 'read')) return { status: 'refused', ...base };
  const raw = record?.[path.reference];
  if (raw === undefined || raw === null || raw === '') return { status: 'empty', ...base };
  if (!perms.can(targetObject, 'read')) return { status: 'refused', ...base };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { status: 'refused', ...base };
  if (!perms.checkField(targetObject, path.field, 'read')) return { status: 'refused', ...base };
  return { status: 'ok', value: (raw as Record<string, unknown>)[path.field], ...base };
}
