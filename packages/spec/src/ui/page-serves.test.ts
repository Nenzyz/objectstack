// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `PageSchema.serves` (ADR-0158 D1) — a record page declares it serves `create`.
 *
 * CD-AC16 (spec half): the key parses on a record page bound to an object,
 * is closed over the one value with an enforcing reader, and is refused
 * on any page that is not a record page bound to an object. Every refusal has
 * a control that differs by one key.
 */
import { describe, expect, it } from 'vitest';
import { PageSchema } from './page.zod';

const record = (extra: Record<string, unknown> = {}) => ({
  name: 'order_record',
  label: 'Order',
  type: 'record' as const,
  object: 'order',
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
  ...extra,
});

const issuesOf = (value: unknown) => {
  const r = PageSchema.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
};

describe('PageSchema.serves (ADR-0158)', () => {
  it('control: a record page without `serves` parses', () => {
    expect(issuesOf(record())).toEqual([]);
  });

  it('a record page bound to an object may serve create', () => {
    const r = PageSchema.safeParse(record({ serves: ['create'] }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.serves).toEqual(['create']);
  });

  it('refuses a value with no enforcing reader', () => {
    expect(issuesOf(record({ serves: ['edit'] })).length).toBeGreaterThan(0);
    expect(issuesOf(record({ serves: ['view'] })).length).toBeGreaterThan(0);
  });

  it('refuses an empty list and a repeated entry', () => {
    expect(issuesOf(record({ serves: [] })).length).toBeGreaterThan(0);
    expect(issuesOf(record({ serves: ['create', 'create'] })).length).toBeGreaterThan(0);
  });

  it('is refused on a record page that binds no object', () => {
    const { object: _o, ...unbound } = record();
    const issues = issuesOf({ ...unbound, serves: ['create'] });
    expect(issues.map((i) => i.path)).toContain('serves');
  });

  it('is refused on a page that is not a record page', () => {
    const home = { name: 'landing', label: 'Landing', type: 'home', regions: [] };
    expect(issuesOf(home)).toEqual([]);
    expect(issuesOf({ ...home, serves: ['create'] }).map((i) => i.path)).toContain('serves');
  });
});

describe('pageServesCreate (ADR-0158 D1)', () => {
  it('reads a record page bound to an object that lists create', async () => {
    const { pageServesCreate } = await import('./default-record-page');
    expect(pageServesCreate(record({ serves: ['create'] }))).toBe(true);
    expect(pageServesCreate(record())).toBe(false);
    expect(pageServesCreate({ ...record({ serves: ['create'] }), object: undefined })).toBe(false);
    expect(pageServesCreate({ ...record({ serves: ['create'] }), type: 'home' })).toBe(false);
    expect(pageServesCreate(null)).toBe(false);
  });
});

describe('serves is for authored (kind: full) record pages (ADR-0158 D1)', () => {
  it('control: a slotted record page parses without serves', () => {
    expect(issuesOf(record({ kind: 'slotted', regions: undefined, slots: {} }))).toEqual([]);
  });
  it('a slotted record page may not serve create: its body is synthesised, not authored', () => {
    const issues = issuesOf(record({ kind: 'slotted', regions: undefined, slots: {}, serves: ['create'] }));
    expect(issues.map((i) => i.path)).toContain('serves');
  });
  it('pageServesCreate answers false for a slotted page', async () => {
    const { pageServesCreate } = await import('./default-record-page');
    expect(pageServesCreate(record({ kind: 'slotted', serves: ['create'] }))).toBe(false);
    expect(pageServesCreate(record({ kind: 'full', serves: ['create'] }))).toBe(true);
  });
});
