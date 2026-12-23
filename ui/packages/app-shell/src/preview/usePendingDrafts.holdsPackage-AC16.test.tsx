// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [AC16] A package route's pending list shows the drafts of the items that
 * route holds. The pair of an App is shared by its member packages, so its
 * `_drafts` ledger carries every member's edits; each draft declares which
 * package it overrides (`overridesPackage`). On `app.vendor.crm` the
 * edit of `app.team.orders`' page is not a pending change.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { fetchPendingDrafts, usePendingDrafts } from './usePendingDrafts.js';

const PAIR = 'app.vendor.crm.custom';
const rows = [
  { type: 'page', name: 'team_contract_record', packageId: PAIR, overridesPackage: 'app.team.orders' },
  { type: 'view', name: 'crm_account.all', packageId: PAIR, overridesPackage: 'app.vendor.crm' },
  { type: 'page', name: 'added_in_pair', packageId: PAIR },
];

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ drafts: rows }) })));
}
afterEach(() => vi.unstubAllGlobals());

describe('overridesPackage', () => {
  it('is read off the served row, and absent when the row declares none', async () => {
    stubFetch();
    const list = await fetchPendingDrafts(PAIR);
    expect(list.map((d) => d.overridesPackage)).toEqual(['app.team.orders', 'app.vendor.crm', undefined]);
  });
});

describe('usePendingDrafts({ holdsPackage })', () => {
  it('the member route lists its own override and the undeclared pair item, with a matching count', async () => {
    stubFetch();
    const { result } = renderHook(() => usePendingDrafts({ packageId: PAIR, holdsPackage: 'app.team.orders' }));
    await waitFor(() => expect(result.current.count).not.toBeNull());
    expect(result.current.entries.map((e) => e.name)).toEqual(['team_contract_record', 'added_in_pair']);
    expect(result.current.count).toBe(2);
  });

  it('the holder route does not list the member\'s edit (AC16)', async () => {
    stubFetch();
    const { result } = renderHook(() => usePendingDrafts({ packageId: PAIR, holdsPackage: 'app.vendor.crm' }));
    await waitFor(() => expect(result.current.count).not.toBeNull());
    expect(result.current.entries.map((e) => e.name)).toEqual(['crm_account.all', 'added_in_pair']);
    expect(result.current.entries.map((e) => e.name)).not.toContain('team_contract_record');
  });

  it('without `holdsPackage` the scope still shows everything (the App-level view)', async () => {
    stubFetch();
    const { result } = renderHook(() => usePendingDrafts({ packageId: PAIR }));
    await waitFor(() => expect(result.current.count).toBe(3));
  });
});

describe('moved drafts (finding 3)', () => {
  it('a draft declaring the former owner shows on the former owner\'s route only, as the server\'s by-name read agrees', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ drafts: [
      { type: 'page', name: 'moved', packageId: PAIR, overridesPackage: 'app.old' },
    ] }) })));
    const newOwner = renderHook(() => usePendingDrafts({ packageId: PAIR, holdsPackage: 'app.new' }));
    await waitFor(() => expect(newOwner.result.current.count).not.toBeNull());
    expect(newOwner.result.current.count).toBe(0);
    const former = renderHook(() => usePendingDrafts({ packageId: PAIR, holdsPackage: 'app.old' }));
    await waitFor(() => expect(former.result.current.count).toBe(1));
  });
});
