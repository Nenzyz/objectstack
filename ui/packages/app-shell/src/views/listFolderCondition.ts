// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The lossless fold between the Filter builder's nested group and a folder's
 * at-rest `FilterCondition` (ADR-0159 D8, FF1d, FF-AC11).
 *
 * A folder's `filter` nests to any depth (`$and`, `$or`, `$not`), and the data
 * layer stores and evaluates it as written. The `ViewFilter` fold
 * (`viewFilterFold.ts`) has no nested form and keeps refusing one; this is the
 * second fold, used by folders only, so `(A AND (B OR C)) AND NOT D` opens in
 * the builder as groups and goes back as the same condition.
 *
 * - A group is `{ id, logic, not?, explicit?, map?, conditions }`; a member is a
 *   builder row (`field`, `operator`, `value`) or another group.
 * - `not` marks `{ $not: <group> }`. `explicit` and `map` are written only by
 *   the opening fold and say which spelling a stored group had (`$and: [x]`
 *   with one member, a bare field map), so an untouched group is written back
 *   as an equivalent condition (`{ $eq: 5 }` is written `5`). A group made in the builder carries neither and is written
 *   canonically. Each hint is checked at write time and not used when the
 *   members no longer fit it (an `explicit` group left with one member keeps its list), so the written condition is always right.
 * - What cannot be held (a related-column path, an operator the builder lacks,
 *   `$nor`) opens as `null`: the folder is shown read-only and never rewritten.
 */

import { toFilterNode } from '@object-ui/core';
import { parseFilterAST } from '@objectstack/spec/data';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { foldFilterGroupToSpecRules } from './viewFilterFold.js';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Why a Filter panel cannot become a folder's condition (the fold's refusal is added by the caller). */
export type ConditionLoweringRefusal = 'empty' | 'unsupported';

/** A view's `filter` (spec rules) as a folder's `FilterCondition`, through the one spec lowering. */
export function specRulesToCondition(
  rules: unknown,
): { ok: true; condition: Record<string, unknown> } | { ok: false; reason: ConditionLoweringRefusal } {
  if (!Array.isArray(rules) || rules.length === 0) return { ok: false, reason: 'empty' };
  try {
    const condition = parseFilterAST(toFilterNode(rules) as never);
    if (!isRecord(condition) || Object.keys(condition).length === 0) return { ok: false, reason: 'empty' };
    return { ok: true, condition };
  } catch {
    return { ok: false, reason: 'unsupported' };
  }
}

/** The `$` operators the builder holds, by the canonical row operator they are written from. */
const OPERATOR_OF_CONDITION: Record<string, string> = {
  $ne: 'not_equals',
  $gt: 'greater_than',
  $gte: 'greater_than_or_equal',
  $lt: 'less_than',
  $lte: 'less_than_or_equal',
  $in: 'in',
  $nin: 'not_in',
  $contains: 'contains',
  $notContains: 'not_contains',
  $icontains: 'icontains',
  $startsWith: 'starts_with',
  $endsWith: 'ends_with',
  $between: 'between',
};

export interface FlatRule {
  field: string;
  operator: string;
  value?: unknown;
}

/** One field's entry of a condition as builder rows; `null` when the builder cannot hold it. */
export function rulesOfField(field: string, spec: unknown): FlatRule[] | null {
  if (spec === null || spec === undefined) return null;
  if (Array.isArray(spec)) return null;
  if (!isRecord(spec)) return [{ field, operator: 'equals', value: spec }];
  const keys = Object.keys(spec);
  if (keys.length === 0 || !keys.every((k) => k.startsWith('$'))) return null;
  const rules: FlatRule[] = [];
  for (const key of keys) {
    const value = spec[key];
    if (key === '$eq') rules.push({ field, operator: 'equals', value });
    else if (key === '$empty' && typeof value === 'boolean') rules.push({ field, operator: value ? 'is_empty' : 'is_not_empty' });
    else if (key === '$null' && typeof value === 'boolean') rules.push({ field, operator: value ? 'is_null' : 'is_not_null' });
    else if (OPERATOR_OF_CONDITION[key]) rules.push({ field, operator: OPERATOR_OF_CONDITION[key], value });
    else return null;
  }
  return rules;
}

// ── opening: condition → builder group ───────────────────────────────────

interface Group {
  id: string;
  logic: 'and' | 'or';
  not?: boolean;
  explicit?: boolean;
  map?: boolean;
  conditions: Array<Group | Row>;
}
interface Row {
  id: string;
  field: string;
  operator: string;
  value?: unknown;
}

const GROUP_KEYS = new Set(['$and', '$or', '$not']);

class Unholdable extends Error {}

/**
 * A stored condition as a nested builder group; `null` for what the builder
 * cannot hold. The inverse of {@link nestedGroupToCondition}.
 */
export function conditionToNestedGroup(condition: unknown): FilterBuilderRowGroup | null {
  if (!isRecord(condition) || Object.keys(condition).length === 0) return null;
  let n = 0;
  const nextId = (kind: string) => `folder-${kind}-${n++}`;

  const rowsOf = (field: string, spec: unknown): Row[] => {
    const rules = rulesOfField(field, spec);
    if (!rules) throw new Unholdable();
    const rows = rules.map((r) => ({ id: nextId('r'), field: r.field, operator: r.operator, value: r.value }));
    // A value the lowering would drop as "unfinished" ('', [], null) cannot be held: it would vanish on save.
    if (rows.some((row) => rowCondition(row) === null)) throw new Unholdable();
    return rows;
  };

  const listOf = (v: unknown): unknown[] => {
    if (!Array.isArray(v) || v.length === 0) throw new Unholdable();
    return v;
  };

  /** One member of a group's list, or the body of a `$not`: a row when a single field entry, else a group. */
  const member = (c: unknown): Group | Row => {
    if (!isRecord(c)) throw new Unholdable();
    const keys = Object.keys(c);
    if (keys.length === 0) throw new Unholdable();
    if (keys.length === 1 && !keys[0]!.startsWith('$')) {
      const rows = rowsOf(keys[0]!, c[keys[0]!]);
      if (rows.length === 1) return rows[0]!;
    }
    return group(c);
  };

  /** A condition record as a group. */
  const group = (c: Record<string, unknown>): Group => {
    const keys = Object.keys(c);
    if (keys.length === 1 && keys[0] === '$and') return { id: nextId('g'), logic: 'and', explicit: true, conditions: listOf(c.$and).map(member) };
    if (keys.length === 1 && keys[0] === '$or') return { id: nextId('g'), logic: 'or', explicit: true, conditions: listOf(c.$or).map(member) };
    if (keys.length === 1 && keys[0] === '$not') {
      const inner = c.$not;
      if (!isRecord(inner)) throw new Unholdable();
      const ik = Object.keys(inner);
      if (ik.length === 1 && (ik[0] === '$and' || ik[0] === '$or')) {
        return { id: nextId('g'), logic: ik[0] === '$or' ? 'or' : 'and', not: true, explicit: true, conditions: listOf(inner[ik[0]!]).map(member) };
      }
      return { id: nextId('g'), logic: 'and', not: true, conditions: [member(inner)] };
    }
    // A bare field map, possibly beside group keys: every key is one member of an AND.
    const conditions: Array<Group | Row> = [];
    for (const key of keys) {
      if (GROUP_KEYS.has(key)) conditions.push(group({ [key]: c[key] }));
      else if (key.startsWith('$')) throw new Unholdable();
      else conditions.push(...rowsOf(key, c[key]));
    }
    return { id: nextId('g'), logic: 'and', map: true, conditions };
  };

  try {
    const keys = Object.keys(condition);
    const only = keys.length === 1 ? keys[0] : undefined;
    if (only === '$and' || only === '$or') {
      const g = group(condition);
      return { ...g, id: 'root' } as unknown as FilterBuilderRowGroup;
    }
    if (only === '$not') {
      // The root has no NOT toggle: it holds the negated group as its one member.
      return { id: 'root', logic: 'and', conditions: [group(condition)] } as unknown as FilterBuilderRowGroup;
    }
    const g = group(condition);
    return { ...g, id: 'root' } as unknown as FilterBuilderRowGroup;
  } catch (e) {
    if (e instanceof Unholdable) return null;
    throw e;
  }
}

// ── lowering: builder group → condition ──────────────────────────────────

const isGroupNode = (c: unknown): c is Group => isRecord(c) && Array.isArray(c.conditions);

/** Whether a builder group holds a nested group or a NOT, or carries a stored spelling: the cases the flat lowering cannot write back unchanged. */
export function hasNestedGroups(group: unknown): boolean {
  if (!isGroupNode(group)) return false;
  if (group.not === true || group.explicit === true || group.map === true) return true;
  return group.conditions.some((c) => isGroupNode(c));
}

/** One finished row as its condition, through the spec lowering; `null` for a blank or unfinished row. */
function rowCondition(row: Row): Record<string, unknown> | null {
  const folded = foldFilterGroupToSpecRules({ id: 'row', logic: 'and', conditions: [row] });
  if (!folded.ok) return null;
  const lowered = specRulesToCondition(folded.rules);
  return lowered.ok ? lowered.condition : null;
}

/** Merge the members of a field map into one record, or `null` when two members collide on a key. */
function mergeFieldMap(parts: Array<Record<string, unknown>>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const part of parts) {
    for (const [key, spec] of Object.entries(part)) {
      if (!(key in out)) {
        out[key] = spec;
        continue;
      }
      // Group keys never merge: two `$not` parts would fuse into one NOT over an AND of both.
      if (GROUP_KEYS.has(key)) return null;
      // The same field twice merges only as operator records with distinct operators.
      const held = out[key];
      if (!isRecord(held) || !isRecord(spec)) return null;
      const hk = Object.keys(held);
      const sk = Object.keys(spec);
      if (!hk.every((k) => k.startsWith('$')) || !sk.every((k) => k.startsWith('$'))) return null;
      if (sk.some((k) => hk.includes(k))) return null;
      out[key] = { ...held, ...spec };
    }
  }
  return out;
}

function lowerGroup(group: Group): Record<string, unknown> | null {
  const parts: Array<Record<string, unknown>> = [];
  for (const c of group.conditions) {
    const part = isGroupNode(c) ? lowerGroup(c) : rowCondition(c as Row);
    if (part) parts.push(part);
  }
  if (parts.length === 0) return null;
  const key = group.logic === 'or' ? '$or' : '$and';
  if (group.not === true) {
    const inner = parts.length === 1 && group.explicit !== true ? parts[0]! : { [key]: parts };
    return { $not: inner };
  }
  if (group.map === true && group.logic !== 'or') {
    const merged = mergeFieldMap(parts);
    if (merged) return merged;
  }
  if (parts.length === 1 && group.explicit !== true) return parts[0]!;
  return { [key]: parts };
}

/** A nested builder group as a folder's `FilterCondition`; `empty` when no row is finished. */
export function nestedGroupToCondition(
  group: unknown,
): { ok: true; condition: Record<string, unknown> } | { ok: false; reason: ConditionLoweringRefusal } {
  if (!isGroupNode(group)) return { ok: false, reason: 'empty' };
  try {
    const condition = lowerGroup(group);
    return condition ? { ok: true, condition } : { ok: false, reason: 'empty' };
  } catch {
    return { ok: false, reason: 'unsupported' };
  }
}
