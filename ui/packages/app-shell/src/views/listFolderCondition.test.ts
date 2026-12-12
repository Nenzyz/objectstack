// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D8 (FF1d, FF-AC11) — the second, lossless fold between the Filter
 * builder's nested group and a folder's at-rest `FilterCondition`.
 *
 * WHAT IS PINNED.
 *  - `(A AND (B OR C)) AND NOT D` and deeper, with `$and` / `$or` / `$not`
 *    groups, opens as a nested builder group and lowers back to the SAME
 *    condition, key for key (never flattened, never dropped).
 *  - An edit that changes a group's logic or its members changes only that
 *    group.
 *  - What still cannot be held (a related-column path, an unknown operator,
 *    `$nor`) is `null`: read-only, never rewritten.
 *  - The flat lowering for `ViewFilter` (`foldFilterGroupToSpecRules`) keeps
 *    refusing a nested group: FF1d does not widen it.
 */

import { describe, it, expect } from 'vitest';
import { builderGroupToCondition, conditionToBuilderGroup } from './listFolders.js';
import { foldFilterGroupToSpecRules } from './viewFilterFold.js';

const A = { type: 'a' };
const B = { region: 'eu' };
const C = { name: { $contains: 'x' } };
const D = { lead_count: { $gt: 3 } };

const CANONICAL = { $and: [{ $and: [A, { $or: [B, C] }] }, { $not: D }] };
const DEEP = {
  $and: [{ $or: [{ $not: { $and: [{ $or: [{ $not: { $or: [{ $and: [{ $not: { $or: [A, B] } }, C] }, D] } }, A] }, B] } }, C] }, { type: { $in: ['a', 'b'] } }],
};

const roundTrip = (condition: unknown) => {
  const group = conditionToBuilderGroup(condition);
  expect(group).not.toBeNull();
  // The group goes through the builder's JSON boundary (state, props) unchanged.
  const lowered = builderGroupToCondition(JSON.parse(JSON.stringify(group)));
  expect(lowered.ok).toBe(true);
  return lowered.ok ? lowered.condition : undefined;
};

describe('FF-AC11 — the lossless at-rest fold', () => {
  it('(A AND (B OR C)) AND NOT D round-trips unchanged', () => {
    expect(roundTrip(CANONICAL)).toEqual(CANONICAL);
  });

  it('eight levels with $not groups round-trip unchanged', () => {
    expect(roundTrip(DEEP)).toEqual(DEEP);
  });

  it.each([
    ['NOT over a field', { $not: A }],
    ['NOT over an OR group', { $not: { $or: [A, { $and: [B, C] }] } }],
    ['NOT over a one-member AND', { $not: { $and: [A] } }],
    ['double NOT', { $not: { $not: A } }],
    ['a one-member AND', { $and: [A] }],
    ['a top-level mix of fields and a group', { type: 'a', $or: [B, C] }],
    ['two operators on one field', { n: { $gt: 1, $lt: 5 } }],
    ['groups beside fields in a list', { $and: [A, { $or: [B, C] }, { $not: D }] }],
    ['an any-of under a NOT under an any-of', { $or: [{ $not: { $or: [A, B] } }, C] }],
  ])('%s round-trips unchanged', (_n, condition) => {
    expect(roundTrip(condition)).toEqual(condition);
  });

  it('opens nested groups as nested builder groups with their NOT and logic', () => {
    const group = conditionToBuilderGroup(CANONICAL) as any;
    expect(group.logic).toBe('and');
    const inner = group.conditions[0];
    expect(inner.logic).toBe('and');
    expect(inner.conditions[0]).toMatchObject({ field: 'type', operator: 'equals', value: 'a' });
    expect(inner.conditions[1].logic).toBe('or');
    expect(inner.conditions[1].conditions.map((c: any) => c.field)).toEqual(['region', 'name']);
    const notGroup = group.conditions[1];
    expect(notGroup.not).toBe(true);
    expect(notGroup.conditions[0]).toMatchObject({ field: 'lead_count', operator: 'greater_than', value: 3 });
  });

  it('an edit changes only the group it touches', () => {
    const group = JSON.parse(JSON.stringify(conditionToBuilderGroup(CANONICAL)));
    group.conditions[0].conditions[1].logic = 'and';
    const lowered = builderGroupToCondition(group);
    expect(lowered).toEqual({ ok: true, condition: { $and: [{ $and: [A, { $and: [B, C] }] }, { $not: D }] } });
  });

  it('a new group made in the builder lowers canonically and drops empty groups', () => {
    const lowered = builderGroupToCondition({
      id: 'root',
      logic: 'and',
      conditions: [
        { id: 'r1', field: 'type', operator: 'equals', value: 'a' },
        { id: 'g1', logic: 'or', not: true, conditions: [{ id: 'r2', field: 'region', operator: 'equals', value: 'eu' }, { id: 'r3', field: 'region', operator: 'equals', value: 'na' }] },
        { id: 'g2', logic: 'and', conditions: [] },
      ],
    } as never);
    expect(lowered).toEqual({ ok: true, condition: { $and: [{ type: 'a' }, { $not: { $or: [{ region: 'eu' }, { region: 'na' }] } }] } });
  });

  it('a group of only unfinished rows is empty, by name', () => {
    expect(builderGroupToCondition({ id: 'root', logic: 'and', conditions: [{ id: 'g', logic: 'or', conditions: [{ id: 'r', field: 'a', operator: 'equals', value: '' }] }] } as never)).toEqual({ ok: false, reason: 'empty' });
  });

  it('what the builder still cannot hold is null, never flattened', () => {
    expect(conditionToBuilderGroup({ a: { $weird: 1 } })).toBeNull();
    expect(conditionToBuilderGroup({ account: { type: 'a' } })).toBeNull();
    expect(conditionToBuilderGroup({ $and: [A, { $or: [B, { account: { type: 'a' } }] }] })).toBeNull();
    expect(conditionToBuilderGroup({ $nor: [A, B] })).toBeNull();
  });

  it('keeps a flat condition flat', () => {
    const flat = { $and: [{ city: 'Paris' }, { n: { $gt: 3 } }] };
    const group = conditionToBuilderGroup(flat) as any;
    expect(group.conditions.every((c: any) => c.field !== undefined)).toBe(true);
    expect(roundTrip(flat)).toEqual(flat);
  });

  it('FF1d does not widen the ViewFilter carrier: its fold still refuses a nested group', () => {
    expect(foldFilterGroupToSpecRules({ id: 'root', logic: 'and', conditions: [{ id: 'g', logic: 'or', conditions: [] }] })).toEqual({ ok: false, reason: 'nested_group' });
  });

  it('M1: a second NOT group beside a map group never fuses into the first $not', () => {
    const group = JSON.parse(JSON.stringify(conditionToBuilderGroup({ x: 1, $not: { $and: [{ a: 1 }, { b: 2 }] } })));
    group.conditions.push({
      id: 'g-new',
      logic: 'or',
      not: true,
      conditions: [
        { id: 'r-c', field: 'c', operator: 'equals', value: 1 },
        { id: 'r-d', field: 'd', operator: 'equals', value: 2 },
      ],
    });
    expect(builderGroupToCondition(group)).toEqual({
      ok: true,
      condition: { $and: [{ x: 1 }, { $not: { $and: [{ a: 1 }, { b: 2 }] } }, { $not: { $or: [{ c: 1 }, { d: 2 }] } }] },
    });
  });

  it('M2: stored empty values open read-only, never dropped or widened on save', () => {
    expect(conditionToBuilderGroup({ a: { $ne: '' } })).toBeNull();
    expect(conditionToBuilderGroup({ a: '' })).toBeNull();
    expect(conditionToBuilderGroup({ a: { $in: [] } })).toBeNull();
    expect(conditionToBuilderGroup({ a: { $eq: null } })).toBeNull();
    expect(conditionToBuilderGroup({ a: { $ne: null } })).toBeNull();
    expect(conditionToBuilderGroup({ $and: [A, { $or: [B, { a: { $ne: '' } }] }] })).toBeNull();
  });
});
