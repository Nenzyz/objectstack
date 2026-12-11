/**
 * ObjectUI — useRecordPageServesCreate / resolveRecordPage (ADR-0158 D2, D3)
 *
 * The page New opens is the record page the record route would open for the
 * object in the app (apps → isDefault → declaration order) when it declares
 * `serves: ['create']`. There is no second selection rule: a create-serving
 * page that is not the one the record route opens does not count.
 *
 * Each pin has a control that changes one thing.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MetadataCtx, type MetadataContextValue } from '../../context/AppShellContext';
import { resolveRecordPage, useRecordPageServesCreate } from '../usePageAssignment';

type Page = Record<string, unknown>;
const page = (name: string, extra: Page = {}): Page => ({
  name,
  label: name,
  type: 'record',
  object: 'order',
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
  ...extra,
});

function wrapper(opts: { pages: Page[]; status?: 'ready' | 'idle'; loaded?: Page[]; ensure?: ReturnType<typeof vi.fn> }) {
  const ensureType = opts.ensure ?? vi.fn(async () => opts.loaded ?? opts.pages);
  const ctx = {
    apps: [], objects: [], dashboards: [], reports: [],
    pages: opts.pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType, getItem: async () => null, getItemsByType: () => [],
    getTypeStatus: () => opts.status ?? 'ready',
  } as unknown as MetadataContextValue;
  const W = ({ children }: { children: React.ReactNode }) => <MetadataCtx.Provider value={ctx}>{children}</MetadataCtx.Provider>;
  return { W, ensureType };
}

describe('resolveRecordPage', () => {
  it('opens the object\'s default page, else the first record page of the object', () => {
    const a = page('a');
    const b = page('b', { isDefault: true });
    expect(resolveRecordPage([a, b], 'order')?.name).toBe('b');
    expect(resolveRecordPage([a], 'order')?.name).toBe('a');
    expect(resolveRecordPage([a], 'invoice')).toBeNull();
  });
  it('an app-scoped page wins inside its app only', () => {
    const d = page('d', { isDefault: true });
    const s = page('s', { apps: ['sales'] });
    expect(resolveRecordPage([d, s], 'order', 'sales')?.name).toBe('s');
    expect(resolveRecordPage([d, s], 'order', 'support')?.name).toBe('d');
  });
});

describe('useRecordPageServesCreate', () => {
  it('answers synchronously when the page type is loaded: true for a create-serving page', () => {
    const { W } = wrapper({ pages: [page('p', { serves: ['create'] })] });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    expect(result.current('order')).toBe(true);
  });

  it('control: the same page without serves answers false', () => {
    const { W } = wrapper({ pages: [page('p')] });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    expect(result.current('order')).toBe(false);
  });

  it('an object with no record page answers false', () => {
    const { W } = wrapper({ pages: [page('p', { serves: ['create'] })] });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    expect(result.current('invoice')).toBe(false);
  });

  it('a create-serving page the record route would not open does not count', () => {
    const { W } = wrapper({
      pages: [page('opens', { isDefault: true }), page('other', { serves: ['create'] })],
    });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    expect(result.current('order')).toBe(false);
  });

  it('the app scoped page decides inside its app', () => {
    const { W } = wrapper({
      pages: [page('d', { isDefault: true }), page('s', { apps: ['sales'], serves: ['create'] })],
    });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    expect(result.current('order', 'sales')).toBe(true);
    expect(result.current('order', 'support')).toBe(false);
  });

  it('when the page type is not loaded it awaits ensureType once and decides on what it returns', async () => {
    const loaded = [page('p', { serves: ['create'] })];
    const { W, ensureType } = wrapper({ pages: [], status: 'idle', loaded });
    const { result } = renderHook(() => useRecordPageServesCreate(), { wrapper: W });
    const answer = result.current('order');
    expect(answer).toBeInstanceOf(Promise);
    await expect(answer).resolves.toBe(true);
    expect(ensureType).toHaveBeenCalledWith('page');
  });
});
