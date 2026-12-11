/**
 * ADR-0158 D3 — `useRecordFormTarget`: the one place every New entrance asks
 * whether the object's record page serves create, then runs
 * `resolveRecordFormTarget`. Synchronous when the page type is loaded, a
 * promise when it is not; a non-create is never delayed.
 */
import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { useRecordFormTarget, whenTarget } from './useRecordFormTarget';

const order = (extra: Record<string, unknown> = {}) => ({
  name: 'order_record', type: 'record', object: 'order', kind: 'full', isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }], ...extra,
});

function setup(pages: any[], status: 'ready' | 'idle' = 'ready') {
  const ensureType = vi.fn(async () => pages);
  const meta: any = {
    apps: [{ name: 'sales' }], objects: [], dashboards: [], reports: [], pages: status === 'ready' ? pages : [],
    loading: false, error: null, refresh: async () => {}, invalidate: () => {}, ensureType,
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => status,
  };
  const W = ({ children }: { children: React.ReactNode }) => <MetadataCtx.Provider value={meta}>{children}</MetadataCtx.Provider>;
  const { result } = renderHook(() => useRecordFormTarget('sales'), { wrapper: W });
  return { resolve: result.current, ensureType };
}

const def = { name: 'order' };

describe('useRecordFormTarget', () => {
  it('a create of an object whose page serves create is the /new page, synchronously', () => {
    const { resolve } = setup([order({ serves: ['create'] })]);
    expect(resolve({ objectDef: def, baseUrl: '/apps/sales', record: null })).toEqual({ kind: 'page', url: '/apps/sales/order/new' });
  });

  it('control: the same object without serves keeps the modal', () => {
    const { resolve } = setup([order()]);
    expect(resolve({ objectDef: def, baseUrl: '/apps/sales', record: null })).toEqual({ kind: 'modal' });
  });

  it('an edit is never routed to the create page, and never waits', () => {
    const { resolve, ensureType } = setup([order({ serves: ['create'] })], 'idle');
    expect(resolve({ objectDef: def, baseUrl: '/apps/sales', record: { id: '1' } })).toEqual({ kind: 'modal' });
    expect(ensureType).not.toHaveBeenCalled();
  });

  it('a parent link becomes the child page prefill', () => {
    const { resolve } = setup([order({ serves: ['create'] })]);
    expect(resolve({ objectDef: def, baseUrl: '/apps/sales', record: null, link: { field: 'account', parentId: 'a1' } }))
      .toEqual({ kind: 'page', url: '/apps/sales/order/new?account=a1' });
  });

  it('when the page type is not loaded, a create awaits it once and then decides', async () => {
    const { resolve, ensureType } = setup([order({ serves: ['create'] })], 'idle');
    const target = resolve({ objectDef: def, baseUrl: '/apps/sales', record: null });
    expect(target).toBeInstanceOf(Promise);
    await expect(target).resolves.toEqual({ kind: 'page', url: '/apps/sales/order/new' });
    expect(ensureType).toHaveBeenCalledWith('page');
  });

  it('whenTarget runs now for a value and later for a promise', async () => {
    const seen: string[] = [];
    whenTarget({ kind: 'modal' }, (t) => seen.push(t.kind));
    expect(seen).toEqual(['modal']);
    await whenTarget(Promise.resolve({ kind: 'page', url: '/x' } as const), (t) => seen.push(t.kind));
    expect(seen).toEqual(['modal', 'page']);
  });
});
