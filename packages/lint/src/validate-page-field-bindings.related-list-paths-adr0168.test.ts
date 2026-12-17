// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D3 — the lint half of reference-path columns on `record:related_list`:
 * a path is resolved against the CHILD object (`objectName`), one hop, and the
 * refusals name the segment at fault. Generic fixture `fc_fixture_deal` (child)
 * → `fc_fixture_customer`, listed on a `fc_fixture_account` page.
 */
import { describe, it, expect } from 'vitest';
import { validatePageFieldBindings, PAGE_FIELD_PATH_INVALID } from './validate-page-field-bindings.js';

const stack = () => ({
  objects: [
    { name: 'fc_fixture_account', fields: { name: { type: 'text' } } },
    {
      name: 'fc_fixture_deal',
      fields: {
        name: { type: 'text' },
        account: { type: 'lookup', reference: 'fc_fixture_account' },
        customer: { type: 'lookup', reference: 'fc_fixture_customer' },
        tags: { type: 'lookup', reference: 'fc_fixture_customer', multiple: true },
        amount: { type: 'currency' },
      },
    },
    {
      name: 'fc_fixture_customer',
      fields: { name: { type: 'text' }, industry: { type: 'select' }, region: { type: 'lookup', reference: 'fc_fixture_region' } },
    },
  ],
});

const list = (columns: unknown[]) => ({
  type: 'record:related_list',
  properties: { objectName: 'fc_fixture_deal', relationshipField: 'account', columns },
});
const run = (...components: unknown[]) =>
  validatePageFieldBindings({
    ...stack(),
    pages: [{ name: 'account_page', object: 'fc_fixture_account', regions: [{ name: 'main', components }] }],
  });
const paths = (f: ReturnType<typeof run>) => f.filter((x) => x.rule === PAGE_FIELD_PATH_INVALID);

describe('ADR-0168 D3 — related-list path columns, judged on the child object', () => {
  it('a well-formed path, bare or as a ListColumn, raises nothing', () => {
    expect(run(list(['name', 'customer.industry', { field: 'customer.name', label: 'Customer' }]))).toEqual([]);
  });

  it('two hops: refused by name (AC-L3)', () => {
    const f = paths(run(list(['customer.industry.x'])));
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].message).toContain('customer.industry.x');
    expect(f[0].path).toContain('columns[0]');
  });

  it('a first segment that is not a field of the CHILD object: refused, naming it', () => {
    // `name` exists on the account (the page object) but the path resolves on the child deal.
    const f = paths(run(list([{ field: 'missing.name' }])));
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"missing"');
    expect(f[0].message).toContain('fc_fixture_deal');
    expect(f[0].path).toContain('columns[0].field');
  });

  it('a first segment that is not a single-value reference: refused', () => {
    expect(paths(run(list(['amount.x'])))).toHaveLength(1);
    const multi = paths(run(list(['tags.name'])));
    expect(multi).toHaveLength(1);
    expect(multi[0].message).toMatch(/multi-value/);
  });

  it('a missing target field: refused, naming it', () => {
    const f = paths(run(list(['customer.missing'])));
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"missing"');
    expect(f[0].message).toContain('fc_fixture_customer');
  });

  it('a path resolving against the page object (not the child) is not accepted', () => {
    // The page object `fc_fixture_account` has no `customer`; only the child does.
    expect(paths(run(list(['customer.name'])))).toEqual([]);
    expect(paths(run(list(['account.name'])))).toHaveLength(0);
  });
});
