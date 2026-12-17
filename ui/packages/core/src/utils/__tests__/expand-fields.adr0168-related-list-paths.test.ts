/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D3 — the column-derived expand of a related list learns a one-hop
 * path's first segment. `customer.industry` expands `customer` (a path column
 * reads the row's expanded reference); a path of two or more hops expands
 * nothing, a path whose first segment is no reference expands nothing, and a
 * bare column still expands exactly what it did.
 */
import { describe, it, expect } from 'vitest';
import { buildExpandFields } from '../expand-fields';

const dealFields = {
  name: { type: 'text' },
  customer: { type: 'lookup', reference: 'fc_fixture_customer' },
  contact: { type: 'lookup', reference: 'fc_fixture_person' },
  owner: { type: 'user' },
};

describe('buildExpandFields — one-hop path columns (ADR-0168 D3)', () => {
  it('a path column expands its first segment', () => {
    expect(buildExpandFields(dealFields, ['name', 'customer.industry'])).toEqual(['customer']);
  });

  it('a ListColumn path expands its first segment too', () => {
    expect(buildExpandFields(dealFields, [{ field: 'contact.job_title' }])).toEqual(['contact']);
  });

  it('a bare reference column and a path over it expand it once', () => {
    expect(buildExpandFields(dealFields, ['customer', 'customer.industry'])).toEqual(['customer']);
  });

  it('a path of two hops expands nothing', () => {
    expect(buildExpandFields(dealFields, ['customer.owner.name'])).toEqual([]);
  });

  it('a path whose first segment is not a reference expands nothing', () => {
    expect(buildExpandFields(dealFields, ['name.first'])).toEqual([]);
  });

  it('bare columns are unchanged', () => {
    expect(buildExpandFields(dealFields, ['name', 'owner'])).toEqual(['owner']);
  });
});
