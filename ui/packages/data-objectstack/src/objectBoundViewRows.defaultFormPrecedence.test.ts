/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CD6 — `objectBoundViewRows` is "the same rule as `GET /meta/view?object=`":
 * of several packages' default forms under one key it keeps the winner of the
 * default-form rule (package-less, then `_packageRank`, then unranked), in any
 * arrival order.
 */
import { describe, it, expect } from 'vitest';
import { ObjectStackAdapter } from './index';

const rows = (adapterRows: any[]) => (ObjectStackAdapter as any).objectBoundViewRows({ items: adapterRows }, 'crm_contract');
const form = (id: string, pkg?: string, rank?: number) => ({
  id, name: 'crm_contract.form', object: 'crm_contract', viewKind: 'form', isDefault: true,
  ...(pkg ? { _packageId: pkg } : {}), ...(rank === undefined ? {} : { _packageRank: rank }),
});
const list = { id: 'list', name: 'crm_contract.all', object: 'crm_contract', viewKind: 'list' };
const named = { id: 'named', name: 'crm_contract.wizard', object: 'crm_contract', viewKind: 'form', isDefault: false, _packageId: 'p.hot', _packageRank: 1 };

describe('objectBoundViewRows: same-key default forms (CD6)', () => {
  const hot = form('hot', 'p.hot', 1);
  const tcrm = form('tcrm', 'p.tcrm', 7);
  const env = form('env');
  const ghost = form('ghost', 'p.ghost');

  it.each([[[hot, tcrm]], [[tcrm, hot]], [[ghost, tcrm, hot]], [[tcrm, ghost, hot]]])('keeps the later package\'s form in any order', (order) => {
    const out = rows([list, named, ...order]);
    expect(out.filter((v: any) => v.name === 'crm_contract.form').map((v: any) => v.id)).toEqual(['tcrm']);
    expect(out.map((v: any) => v.id)).toContain('list');
    expect(out.map((v: any) => v.id)).toContain('named');
  });

  it.each([[[env, tcrm, hot]], [[tcrm, env, hot]], [[hot, tcrm, env]]])('a package-less form outranks every package', (order) => {
    expect(rows(order).map((v: any) => v.id)).toEqual(['env']);
  });
});
