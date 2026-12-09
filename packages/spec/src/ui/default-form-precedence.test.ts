// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// CD6 — the ONE rule for which default form a key resolves to when several
// packages each serve one. Every door reads it from here.

import { describe, it, expect } from 'vitest';
import {
  isDefaultFormView,
  outranksDefaultForm,
  pickDefaultForm,
  dropOutrankedDefaultForms,
  type DefaultFormRankStamp,
} from './default-form-precedence';

const f = (id: string, pkg?: string, rank?: number, extra: Record<string, unknown> = {}) => ({
  id, name: 'o.form', object: 'o', viewKind: 'form', isDefault: true,
  ...(pkg === undefined ? {} : { _packageId: pkg }),
  ...(rank === undefined ? {} : { _packageRank: rank }), ...extra,
});

const permutations = <T,>(xs: T[]): T[][] =>
  xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));

describe('isDefaultFormView', () => {
  it('is a form item with isDefault true', () => {
    expect(isDefaultFormView(f('a', 'p', 0))).toBe(true);
    expect(isDefaultFormView(f('a', 'p', 0, { isDefault: false }))).toBe(false);
    expect(isDefaultFormView(f('a', 'p', 0, { viewKind: 'list' }))).toBe(false);
    expect(isDefaultFormView(null)).toBe(false);
  });
});

describe('precedence: package-less > ranked (by rank) > unranked package; ties go to the later arrival', () => {
  const env = f('env');                 // package-less
  const tcrm = f('tcrm', 'p.tcrm', 9);  // ranked, later in the composition
  const hot = f('hot', 'p.hot', 3);     // ranked
  const ghost = f('ghost', 'p.ghost');  // package not in the registry: unranked

  it.each(permutations([env, tcrm, hot, ghost]))('the winner is the same in every arrival order (%#)', (...order) => {
    expect(pickDefaultForm(order as any[])!.id).toBe('env');
  });

  it.each(permutations([tcrm, hot, ghost]))('without a package-less row the highest rank wins (%#)', (...order) => {
    expect(pickDefaultForm(order as any[])!.id).toBe('tcrm');
  });

  it.each(permutations([hot, ghost]))('an unranked package item never beats a ranked one (%#)', (...order) => {
    expect(pickDefaultForm(order as any[])!.id).toBe('hot');
  });

  it('equal standing: the later arrival wins', () => {
    expect(pickDefaultForm([f('a', 'p1'), f('b', 'p2')])!.id).toBe('b');
    expect(pickDefaultForm([f('a', 'p1', 2), f('b', 'p2', 2)])!.id).toBe('b');
    expect(outranksDefaultForm(f('b', 'p2'), f('a', 'p1'))).toBe(true);
  });

  it('outranksDefaultForm is the pairwise form of the same order', () => {
    expect(outranksDefaultForm(tcrm, hot)).toBe(true);
    expect(outranksDefaultForm(hot, tcrm)).toBe(false);
    expect(outranksDefaultForm(env, tcrm)).toBe(true);
    expect(outranksDefaultForm(ghost, hot)).toBe(false);
  });

  it('the sys_metadata sentinel is package-less, as the protocol reads it (boundPackageOf)', () => {
    const stored = f('stored', 'sys_metadata');
    for (const order of permutations([stored, tcrm, hot, ghost])) {
      expect(pickDefaultForm(order as any[])!.id).toBe('stored');
    }
    expect(outranksDefaultForm(stored, tcrm)).toBe(true);
    expect(outranksDefaultForm(tcrm, stored)).toBe(false);
  });

  it('reads the key the server stamps: DefaultFormRankStamp is the contract', () => {
    const stamp: DefaultFormRankStamp = { _packageId: 'p', _packageRank: 4 };
    expect(outranksDefaultForm({ ...f('x'), ...stamp }, { ...f('y'), ...stamp, _packageRank: 3 })).toBe(true);
    expect(outranksDefaultForm({ ...f('y'), ...stamp, _packageRank: 3 }, { ...f('x'), ...stamp })).toBe(false);
  });

  it('picks nothing from a list with no default form', () => {
    expect(pickDefaultForm([f('n', 'p', 1, { isDefault: false })])).toBeUndefined();
  });
});

describe('dropOutrankedDefaultForms', () => {
  it('keeps one default form per (object, name) and everything else, in place', () => {
    const named = f('named', 'p.hot', 3, { name: 'o.wizard', isDefault: false });
    const list = { id: 'list', name: 'o.all', object: 'o', viewKind: 'list' };
    const other = f('other-object', 'p.hot', 3, { object: 'o2', name: 'o2.form' });
    for (const order of permutations([f('hot', 'p.hot', 3), f('tcrm', 'p.tcrm', 9)])) {
      const out = dropOutrankedDefaultForms([named, ...order, list, other] as any[]);
      expect(out.map((v: any) => v.id).sort()).toEqual(['list', 'named', 'other-object', 'tcrm']);
    }
  });
});
