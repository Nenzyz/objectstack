/**
 * ADR-0158 D3 — the one resolver. For a CREATE of an object whose record page
 * serves create, `resolveRecordFormTarget` answers the `/new` page whatever
 * `editMode` says; an edit, and an object without the page, answer exactly what
 * they answered before.
 */
import { describe, it, expect } from 'vitest';
import { resolveRecordFormTarget } from '../recordFormNavigation';

const baseUrl = '/apps/sales';

describe('resolveRecordFormTarget with a create-serving record page', () => {
  it('create → the /new page, though editMode is unset (modal today)', () => {
    expect(resolveRecordFormTarget({ objectDef: { name: 'order' }, baseUrl, record: null, createPage: true }))
      .toEqual({ kind: 'page', url: '/apps/sales/order/new' });
  });

  it('control: the same object without the page keeps the modal', () => {
    expect(resolveRecordFormTarget({ objectDef: { name: 'order' }, baseUrl, record: null }))
      .toEqual({ kind: 'modal' });
    expect(resolveRecordFormTarget({ objectDef: { name: 'order' }, baseUrl, record: null, createPage: false }))
      .toEqual({ kind: 'modal' });
  });

  it('create overrides editMode: modal', () => {
    expect(resolveRecordFormTarget({ objectDef: { name: 'order', editMode: 'modal' }, baseUrl, record: null, createPage: true }))
      .toEqual({ kind: 'page', url: '/apps/sales/order/new' });
  });

  it('an edit is not changed by createPage', () => {
    expect(resolveRecordFormTarget({ objectDef: { name: 'order' }, baseUrl, record: { id: '7' }, createPage: true }))
      .toEqual({ kind: 'modal' });
    expect(resolveRecordFormTarget({ objectDef: { name: 'order', editMode: 'page' }, baseUrl, record: { id: '7' }, createPage: true }))
      .toEqual({ kind: 'page', url: '/apps/sales/order/record/7/edit' });
  });

  it('seed values ride the query string, as they do for editMode: page', () => {
    const t = resolveRecordFormTarget({
      objectDef: { name: 'order' }, baseUrl, record: { start: '2026-12-11' }, createPage: true,
    });
    expect(t).toEqual({ kind: 'page', url: '/apps/sales/order/new?start=2026-12-11' });
  });

  it('a parent link becomes a prefill of the child page', () => {
    const t = resolveRecordFormTarget({
      objectDef: { name: 'contract' }, baseUrl, record: null, createPage: true,
      link: { field: 'account', parentId: 'a/1' },
    });
    expect(t).toEqual({ kind: 'page', url: '/apps/sales/contract/new?account=a%2F1' });
  });

  it('without a base url the path is rooted', () => {
    expect(resolveRecordFormTarget({ objectDef: { name: 'order' }, baseUrl: '', record: null, createPage: true }))
      .toEqual({ kind: 'page', url: '/order/new' });
  });

  it('control: a parent link without the create page is the modal (a child task), even for editMode: page', () => {
    expect(resolveRecordFormTarget({
      objectDef: { name: 'contract', editMode: 'page' }, baseUrl, record: null, link: { field: 'account', parentId: 'a1' },
    })).toEqual({ kind: 'modal' });
  });
});
