/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D1b — the expand contract behind a `record:details` reference path.
 *
 * A path `customer.web` reads the page record's EXPANDED `customer`. The page
 * read carries every reference field of the bound object in `$expand`
 * (`buildExpandFields` over the object's fields, with no column restriction), so
 * a path never needs a block to name what to expand. This pins that read set on
 * the generic fixture deal: single-value references of every kind a path may
 * start from are expanded, and a scalar is not.
 */
import { describe, it, expect } from 'vitest';
import { buildExpandFields } from '../expand-fields';

const dealFields = {
  name: { type: 'text' },
  amount: { type: 'currency' },
  customer: { type: 'lookup', reference: 'fc_fixture_customer' },
  contact: { type: 'lookup', reference: 'fc_fixture_person' },
  stage: { type: 'master_detail', reference: 'fc_fixture_stage' },
  owner: { type: 'user' },
};

describe('ADR-0168 D1b — the page read expands every reference a path may start from', () => {
  it('carries lookup, master_detail and user fields, and no scalar', () => {
    expect(buildExpandFields(dealFields).sort()).toEqual(['contact', 'customer', 'owner', 'stage']);
  });

  it('is independent of what the page\'s blocks name (no column restriction)', () => {
    expect(buildExpandFields(dealFields, undefined)).toEqual(buildExpandFields(dealFields, []));
  });
});
