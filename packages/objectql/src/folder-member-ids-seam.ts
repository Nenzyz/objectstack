// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6] The engine's seam for the `FolderMemberIds` leaf: the part of
 * ADR-0155 D4's shared seam a READ-ONLY leaf needs. Pass-through at the
 * executor boundary (nothing to compose: a driver evaluates the leaf as it is
 * handed it, or refuses it), the position and verb check, the reader rule, and
 * the datasource rule. Nothing here is the sharing leaf's write form, the
 * analytics compile or a boot-time registration check.
 *
 * ## Position
 *
 * Legal only as the `$in` comparand of `id` on the object it names, in the
 * `where` of `find`, `findOne`, `count` or `aggregate`, under `$and`, `$or` and
 * `$not` like any `$in`. Every other place — a write verb, a `having`, an
 * aggregation's own filter, a nested relation's condition, an equality or list
 * member, a field other than `id`, a leaf naming another object — is a
 * composition fault: `INTERNAL_ERROR` / 500, ⛔ never `INVALID_FILTER`, because
 * no request can spell the leaf.
 */

import { FOLDER_MEMBER_OBJECT, isFolderMemberIds, type FolderMemberIds } from '@objectstack/spec/data';
import { readableIdsRefusalError } from './filter-comparand-shape.js';

const READ_VERBS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** One `FolderMemberIds` leaf found in a filter, and where. */
export interface FolderMemberIdsSite {
  readonly leaf: FolderMemberIds;
  readonly at: string;
}

const NO_SITES: readonly FolderMemberIdsSite[] = Object.freeze([]);

function describe(at: string, leaf: FolderMemberIds): string {
  return `${at} holds a FolderMemberIds leaf, "the ids of '${leaf.object}' that are members of a static list folder"`;
}

/**
 * Every `FolderMemberIds` leaf in `node`, in walk order, refusing loudly each
 * one at a position the engine never admits. `path` names the root of `node`
 * (`where`, `having`, `aggregations[i].filter`). A filter with no leaf walks
 * its keys and returns a shared empty list.
 */
export function collectFolderMemberIds(
  object: string,
  operation: string,
  node: unknown,
  path = 'where',
): readonly FolderMemberIdsSite[] {
  const legalPlace = READ_VERBS.has(operation) && path === 'where';
  let sites: FolderMemberIdsSite[] | undefined;
  const onPath = new Set<object>();
  // `fields` are the field keys traversed on the way down (a non-`$` key), so a
  // nested-relation condition `{ account: { id: { $in: leaf } } }` is two deep
  // and refused: its `id` is another object's.
  const visit = (value: unknown, at: string, fields: readonly string[], asInComparand: boolean): void => {
    if (value === null || typeof value !== 'object') return;
    if (isFolderMemberIds(value)) {
      const where = describe(at, value);
      if (!legalPlace) {
        throw readableIdsRefusalError(
          object,
          READ_VERBS.has(operation)
            ? `${operation}('${object}'): ${where}, and the engine admits the leaf only in the where of a read, never in ${path}. ` +
              'The query was NOT run and no driver was asked. Narrow the rows in where instead.'
            : `${operation}('${object}'): ${where}, and a write's predicate never carries one. ` +
              'The write was NOT run and no driver was asked.',
        );
      }
      if (!asInComparand || fields.length !== 1 || fields[0] !== 'id') {
        throw readableIdsRefusalError(
          object,
          `${operation}('${object}'): ${where}, and the engine admits the leaf only as the comparand of $in on the id of ` +
            `'${value.object}' itself: { id: { $in: FolderMemberIds.of(...) } }. The query was NOT run and no driver was asked.`,
        );
      }
      if (value.object !== object) {
        throw readableIdsRefusalError(
          object,
          `${operation}('${object}'): ${where}, and it names '${value.object}', not the listed object '${object}'. ` +
            'The query was NOT run and no driver was asked.',
        );
      }
      (sites ??= []).push({ leaf: value, at });
      return;
    }
    if (onPath.has(value)) return;
    const isArray = Array.isArray(value);
    if (!isArray) {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) return;
    }
    onPath.add(value);
    try {
      if (isArray) {
        (value as unknown[]).forEach((item, i) => visit(item, `${at}[${i}]`, fields, false));
      } else {
        for (const key of Object.keys(value)) {
          const next = key.startsWith('$') ? fields : [...fields, key];
          visit((value as Record<string, unknown>)[key], `${at}.${key}`, next, key === '$in');
        }
      }
    } finally {
      onPath.delete(value);
    }
  };
  visit(node, path, [], false);
  return sites ?? NO_SITES;
}

/** The slice of an execution context the reader rule reads. */
interface ReaderContext {
  readonly userId?: string;
  readonly isSystem?: boolean;
  readonly onBehalfOf?: { readonly userId?: string };
}

/**
 * [ADR-0159 D6, executor seam] The reader rule and the datasource rule for the
 * leaves in a read's final `where`:
 *
 *  - the leaf's reader is the user of the reading context, or that context's
 *    delegator (ADR-0090 D10); a system context is the one exemption. A
 *    mismatch is a composition fault, and the seam never replaces the reader;
 *  - the listed object is bound to the same datasource as
 *    `sys_list_folder_member`: no driver evaluates a subquery across two.
 */
export function assertFolderMemberIdsAdmitted(
  object: string,
  operation: string,
  sites: readonly FolderMemberIdsSite[],
  context: ReaderContext | undefined,
  datasourceOf: (name: string) => string | undefined,
): void {
  if (sites.length === 0) return;
  const system = context?.isSystem === true;
  for (const site of sites) {
    if (!system) {
      const readers = [context?.userId, context?.onBehalfOf?.userId].filter((id): id is string => typeof id === 'string' && id !== '');
      if (!readers.includes(site.leaf.reader)) {
        throw readableIdsRefusalError(
          object,
          `${operation}('${object}'): ${describe(site.at, site.leaf)}, whose reader is not the caller. The leaf is admitted only for ` +
            'the user of the reading context or its delegator; the query was NOT run and no driver was asked.',
        );
      }
    }
  }
  const objectDatasource = datasourceOf(object);
  const memberDatasource = datasourceOf(FOLDER_MEMBER_OBJECT);
  if (objectDatasource !== memberDatasource) {
    const site = sites[0]!;
    throw readableIdsRefusalError(
      object,
      `${operation}('${object}'): ${describe(site.at, site.leaf)}, and '${object}' is bound to datasource ` +
        `'${String(objectDatasource)}' while '${FOLDER_MEMBER_OBJECT}' is bound to '${String(memberDatasource)}': no driver evaluates ` +
        'a subquery across two datasources. The query was NOT run and no driver was asked.',
    );
  }
}
