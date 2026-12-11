// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D4 — the `listFolders` metadata type: the declared half of a
 * package's predefined folders, keyed per object beside `listViews`.
 */
import { describe, it, expect } from 'vitest';
import { ListFolderSchema, ListFoldersSchema, listFolderKeyOf, declaredListFolderId } from './list-folder.zod';
import { ViewSchema } from './view.zod';

const dyn = (over: Record<string, unknown> = {}) => ({
  label: 'Open',
  kind: 'dynamic',
  filter: { status: 'open' },
  ...over,
});

describe('ListFolderSchema (ADR-0159 D4)', () => {
  it('parses a dynamic folder with a filter and a label', () => {
    const r = ListFolderSchema.safeParse(dyn());
    expect(r.success).toBe(true);
  });

  it('defaults kind to dynamic', () => {
    const r = ListFolderSchema.parse({ label: 'x', filter: { status: 'open' } });
    expect(r.kind).toBe('dynamic');
  });

  it('holds a nested filter at depth (FF-AC11, declared half)', () => {
    const filter = { $and: [{ type: 'a' }, { $or: [{ b: 1 }, { c: 2 }] }, { $not: { d: 3 } }] };
    const r = ListFolderSchema.safeParse(dyn({ filter }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.filter).toEqual(filter);
  });

  it('refuses a dynamic folder with no filter, and a static folder with one', () => {
    expect(ListFolderSchema.safeParse({ label: 'x', kind: 'dynamic' }).success).toBe(false);
    expect(ListFolderSchema.safeParse({ label: 'x', kind: 'static', filter: { a: 1 } }).success).toBe(false);
    expect(ListFolderSchema.safeParse({ label: 'x', kind: 'static' }).success).toBe(true);
  });

  it('refuses an unknown key (strict)', () => {
    expect(ListFolderSchema.safeParse(dyn({ colour: 'red' })).success).toBe(false);
  });

  it('takes an access list of principals, read or edit only', () => {
    const ok = ListFolderSchema.safeParse(
      dyn({ access: [{ principal_type: 'team', principal: 'sales', access: 'read' }, { principal_type: 'unit_and_subordinates', principal: 'root', access: 'edit' }] }),
    );
    expect(ok.success).toBe(true);
    const del = ListFolderSchema.safeParse(dyn({ access: [{ principal_type: 'user', principal: 'u1', access: 'delete' }] }));
    expect(del.success).toBe(false);
    const bad = ListFolderSchema.safeParse(dyn({ access: [{ principal_type: 'queue', principal: 'q', access: 'read' }] }));
    expect(bad.success).toBe(false);
  });

  it('takes favorite and a view_config of columns and sort', () => {
    const r = ListFolderSchema.safeParse(
      dyn({ favorite: true, view_config: { columns: ['name', 'status'], sort: [{ field: 'name', order: 'asc' }] } }),
    );
    expect(r.success).toBe(true);
  });
});

describe('ListFoldersSchema (the record keyed per folder)', () => {
  it('accepts a two-level set: a parent with dynamic children, plus a static folder', () => {
    const r = ListFoldersSchema.safeParse({
      by_type: dyn({ label: 'By type' }),
      by_type_a: dyn({ label: 'A', parent: 'by_type', filter: { type: 'a' } }),
      by_type_b: dyn({ label: 'B', parent: 'by_type', filter: { type: 'b' } }),
      picked: { label: 'Picked', kind: 'static' },
    });
    expect(r.success).toBe(true);
  });

  it('refuses a parent that is not a key of the same object', () => {
    const r = ListFoldersSchema.safeParse({ child: dyn({ parent: 'nope' }) });
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues)).toContain('nope');
  });

  it('refuses a folder that is its own parent and a longer cycle', () => {
    expect(ListFoldersSchema.safeParse({ a: dyn({ parent: 'a' }) }).success).toBe(false);
    expect(ListFoldersSchema.safeParse({ a: dyn({ parent: 'b' }), b: dyn({ parent: 'c' }), c: dyn({ parent: 'a' }) }).success).toBe(false);
  });

  it('refuses a static folder as a parent of nothing special, but allows a static parent (a grouping)', () => {
    // A tree is a grouping: any kind may parent any kind.
    const r = ListFoldersSchema.safeParse({ g: { label: 'G', kind: 'static' }, d: dyn({ parent: 'g' }) });
    expect(r.success).toBe(true);
  });

  it('refuses a key that is not a lowercase identifier (it ends up in an id)', () => {
    expect(ListFoldersSchema.safeParse({ 'Bad Key': dyn() }).success).toBe(false);
    expect(ListFoldersSchema.safeParse({ 'a:b': dyn() }).success).toBe(false);
  });
});

describe('the view container carries listFolders (ADR-0159 D4)', () => {
  it('parses a container with listFolders beside listViews', () => {
    const r = ViewSchema.safeParse({
      listViews: { all: { type: 'grid', data: { provider: 'object', object: 'ff_fixture_account' }, columns: ['name'] } },
      listFolders: { open: dyn() },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(Object.keys(r.data.listFolders ?? {})).toEqual(['open']);
  });

  it('a container of listFolders alone is not an empty container', () => {
    expect(ViewSchema.safeParse({ listFolders: { open: dyn() } }).success).toBe(true);
  });

  it('refuses an invalid folder set inside the container', () => {
    expect(ViewSchema.safeParse({ listFolders: { c: dyn({ parent: 'zz' }) } }).success).toBe(false);
  });
});

describe('declared ids (ADR-0159 D5)', () => {
  it('forms pkg:<package>:<object>:<key> and parses it back', () => {
    const id = declaredListFolderId('app.fixture', 'ff_fixture_account', 'by_type');
    expect(id).toBe('pkg:app.fixture:ff_fixture_account:by_type');
    expect(listFolderKeyOf(id)).toEqual({ packageId: 'app.fixture', object: 'ff_fixture_account', key: 'by_type' });
    expect(listFolderKeyOf('01HXYZ')).toBeUndefined();
  });
});
