// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0168 D4 — `record:related_list` publishes the three chrome keys its inner
// `RelatedList` already honours: `collapsible`, `defaultCollapsed`, `filterable`.
// ADR-0168 D3 — a column may be a one-hop reference path (`customer.industry`),
// resolved against the child object; the spec accepts it (the lint judges it).

import { describe, expect, it } from 'vitest';
import { ComponentPropsMap, RecordRelatedListProps } from './component.zod';

const BASE = { objectName: 'deal', relationshipField: 'account' } as const;

describe('ADR-0168 D4: related-list chrome keys', () => {
  it('accepts collapsible, defaultCollapsed and filterable', () => {
    const r = RecordRelatedListProps.safeParse({
      ...BASE, collapsible: true, defaultCollapsed: true, filterable: true,
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data).toMatchObject({ collapsible: true, defaultCollapsed: true, filterable: true });
  });

  it('leaves the keys absent when not authored (no default is invented)', () => {
    const r = RecordRelatedListProps.safeParse(BASE);
    expect(r.success).toBe(true);
    const data = (r.success ? r.data : {}) as Record<string, unknown>;
    expect(data.collapsible).toBeUndefined();
    expect(data.defaultCollapsed).toBeUndefined();
    expect(data.filterable).toBeUndefined();
  });

  it('refuses a non-boolean value', () => {
    expect(RecordRelatedListProps.safeParse({ ...BASE, collapsible: 'yes' }).success).toBe(false);
    expect(RecordRelatedListProps.safeParse({ ...BASE, filterable: 1 }).success).toBe(false);
  });

  it('is reachable through the per-type door', () => {
    const door = ComponentPropsMap['record:related_list'];
    expect(door.safeParse({ ...BASE, filterable: true }).success).toBe(true);
  });
});

describe('ADR-0168 D3: reference-path columns', () => {
  it('accepts a path as a bare column and as ListColumn.field', () => {
    expect(RecordRelatedListProps.safeParse({ ...BASE, columns: ['name', 'customer.industry'] }).success).toBe(true);
    expect(
      RecordRelatedListProps.safeParse({ ...BASE, columns: [{ field: 'customer.industry', label: 'Industry' }] }).success,
    ).toBe(true);
  });
});
