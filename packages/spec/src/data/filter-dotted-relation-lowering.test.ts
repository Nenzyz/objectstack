// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { parseFilterAST } from './filter.zod';
import { lowerDottedRelationFilterPaths } from './filter-dotted-head';

const FIELDS = {
  status: { type: 'lookup' },
  owner: { type: 'user' },
  title: { type: 'text' },
  address: { type: 'json' },
};

describe('lowerDottedRelationFilterPaths — array filter rules cannot nest, so a one-level dotted relation path is lowered to the nested relation form', () => {
  it('lowers a flag rule: status.is_final = false', () => {
    const cond = parseFilterAST([['status.is_final', '=', false]]);
    expect(lowerDottedRelationFilterPaths(cond, FIELDS)).toEqual({ status: { is_final: false } });
  });

  it('lowers a code-in rule, keeping the operator object beneath the relation', () => {
    const cond = parseFilterAST([['status.code', 'in', ['open', 'in_progress']]]);
    expect(lowerDottedRelationFilterPaths(cond, FIELDS)).toEqual({
      status: { code: { $in: ['open', 'in_progress'] } },
    });
  });

  it('descends through $and / $or / $not', () => {
    const cond = {
      $and: [
        { title: 'x' },
        { $or: [{ 'status.is_final': true }, { $not: { 'owner.region': 'NA' } }] },
      ],
    };
    expect(lowerDottedRelationFilterPaths(cond as never, FIELDS)).toEqual({
      $and: [
        { title: 'x' },
        { $or: [{ status: { is_final: true } }, { $not: { owner: { region: 'NA' } } }] },
      ],
    });
  });

  it('two paths under one relation stay two conditions (merged), never one overwriting the other', () => {
    const cond = { 'status.is_final': false, 'status.code': 'open' };
    expect(lowerDottedRelationFilterPaths(cond as never, FIELDS)).toEqual({
      status: { is_final: false, code: 'open' },
    });
  });

  it('a path colliding with an explicit condition on the relation is AND-composed, not overwritten', () => {
    const cond = { status: 'abc', 'status.is_final': false };
    expect(lowerDottedRelationFilterPaths(cond as never, FIELDS)).toEqual({
      status: 'abc',
      $and: [{ status: { is_final: false } }],
    });
  });

  it('leaves everything else alone and returns the input by reference when nothing is lowered', () => {
    const cond = { title: 'x', 'address.city': 'Kyiv', 'title.x': 1, 'status.a.b': 2, 'ghost.x': 3 };
    expect(lowerDottedRelationFilterPaths(cond as never, FIELDS)).toBe(cond);
  });
});
