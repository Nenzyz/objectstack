// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D11 (FF1b) — the pure half of the folder tree in the console: how
 * the flat list the server serves becomes a tree, how it is searched, how a
 * folder's stored `FilterCondition` and the Filter panel's rows convert to one
 * another, and how a selected folder reaches the list's read.
 *
 * WHAT IS PINNED.
 *  - The tree nests by `parent`, in label order; a parent the reader cannot
 *    see puts the child at the top level, never under a stub (ADR D5).
 *  - Search keeps a folder that matches and the ancestors that lead to it.
 *  - Favourites are the starred folders, flat, in label order.
 *  - A Filter panel group becomes a `FilterCondition` through the one spec
 *    lowering (never a hand-written operator table); a nested group lowers
 *    through the lossless fold (FF1d, listFolderCondition.test.ts).
 *  - A stored condition the flat builder can hold opens as builder rows; one
 *    it cannot (a related-column path, `$nor`, an unknown operator) is `null`, shown
 *    read-only with a readable summary and never flattened (ADR D8, Q3).
 *  - `withFolder` adds `folder=<id>` to the reads of the listed object only.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  buildFolderTree,
  favouriteFolders,
  searchFolderTree,
  builderGroupToCondition,
  conditionToBuilderGroup,
  describeCondition,
  withFolder,
  readFolderRows,
  folderMayDo,
  type ListFolder,
} from './listFolders.js';

const folder = (over: Partial<ListFolder> & { id: string; label: string }): ListFolder => ({
  parent: null,
  kind: 'dynamic',
  declared: false,
  access: 'owner',
  actions: [],
  favorite: false,
  ...over,
});

describe('buildFolderTree', () => {
  it('nests by parent and orders siblings by label', () => {
    const tree = buildFolderTree([
      folder({ id: 'b', label: 'Beta' }),
      folder({ id: 'c2', label: 'Zed child', parent: 'a' }),
      folder({ id: 'a', label: 'Alpha' }),
      folder({ id: 'c1', label: 'Able child', parent: 'a' }),
    ]);
    expect(tree.map((n) => n.folder.id)).toEqual(['a', 'b']);
    expect(tree[0].children.map((n) => n.folder.id)).toEqual(['c1', 'c2']);
  });

  it('shows a child whose parent the reader cannot see at the top level', () => {
    const tree = buildFolderTree([folder({ id: 'x', label: 'Orphan', parent: 'hidden-parent' })]);
    expect(tree.map((n) => n.folder.id)).toEqual(['x']);
  });

  it('does not loop on a parent cycle', () => {
    const tree = buildFolderTree([
      folder({ id: 'a', label: 'A', parent: 'b' }),
      folder({ id: 'b', label: 'B', parent: 'a' }),
    ]);
    expect(tree.length).toBeGreaterThan(0);
  });
});

describe('favouriteFolders / searchFolderTree', () => {
  const all = [
    folder({ id: 'p', label: 'Paris leads' }),
    folder({ id: 'pc', label: 'Open', parent: 'p', favorite: true }),
    folder({ id: 'l', label: 'London leads' }),
  ];

  it('lists the starred folders flat, in label order', () => {
    expect(favouriteFolders(all).map((f) => f.id)).toEqual(['pc']);
  });

  it('keeps a match and the ancestors that lead to it, case-insensitively', () => {
    const found = searchFolderTree(buildFolderTree(all), 'OPEN');
    expect(found.map((n) => n.folder.id)).toEqual(['p']);
    expect(found[0].children.map((n) => n.folder.id)).toEqual(['pc']);
    expect(searchFolderTree(buildFolderTree(all), '  ')).toHaveLength(2);
    expect(searchFolderTree(buildFolderTree(all), 'nothing')).toEqual([]);
  });
});

describe('readFolderRows', () => {
  it('reads the envelope the list door answers and drops what is not a folder', () => {
    const rows = readFolderRows({ success: true, data: { folders: [{ id: 'a', label: 'A', parent: null, kind: 'dynamic', declared: false, access: 'read', actions: ['copy'], favorite: true }, { nope: 1 }] } });
    expect(rows.map((r) => r.id)).toEqual(['a']);
    expect(readFolderRows({ success: false })).toEqual([]);
  });
});

describe('folderMayDo', () => {
  it('offers an action only when the server listed it for the reader', () => {
    const f = folder({ id: 'a', label: 'A', actions: ['rename', 'copy'] });
    expect(folderMayDo(f, 'rename')).toBe(true);
    expect(folderMayDo(f, 'delete')).toBe(false);
  });
});

describe('builderGroupToCondition', () => {
  const row = (field: string, operator: string, value?: unknown) => ({ id: field, field, operator, value }) as never;

  it('lowers the panel group through the spec lowering', () => {
    const one = builderGroupToCondition({ id: 'root', logic: 'and', conditions: [row('city', 'equals', 'Paris')] } as never);
    expect(one).toEqual({ ok: true, condition: { city: 'Paris' } });
    const two = builderGroupToCondition({ id: 'root', logic: 'and', conditions: [row('city', 'equals', 'Paris'), row('n', 'greater_than', 3)] } as never);
    expect(two).toEqual({ ok: true, condition: { $and: [{ city: 'Paris' }, { n: { $gt: 3 } }] } });
  });

  it('refuses an empty panel by name, and lowers a nested group losslessly (FF1d)', () => {
    expect(builderGroupToCondition({ id: 'root', logic: 'and', conditions: [] } as never)).toEqual({ ok: false, reason: 'empty' });
    expect(builderGroupToCondition({ id: 'root', logic: 'and', conditions: [{ id: 'g', logic: 'or', conditions: [row('a', 'equals', 1)] }] } as never)).toEqual({ ok: true, condition: { a: 1 } });
  });
});

describe('conditionToBuilderGroup / describeCondition', () => {
  it('opens a flat stored condition as builder rows, the inverse of the lowering', () => {
    const condition = { $and: [{ city: 'Paris' }, { n: { $gt: 3 } }, { s: { $contains: 'x' } }, { e: { $empty: true } }] };
    const group = conditionToBuilderGroup(condition);
    expect(group?.logic).toBe('and');
    expect(group?.conditions.map((c) => [c.field, c.operator, c.value])).toEqual([
      ['city', 'equals', 'Paris'],
      ['n', 'greater_than', 3],
      ['s', 'contains', 'x'],
      ['e', 'is_empty', undefined],
    ]);
    const back = builderGroupToCondition(group as never);
    expect(back).toEqual({ ok: true, condition });
  });

  it('reads a flat any-of as logic or', () => {
    expect(conditionToBuilderGroup({ $or: [{ a: 1 }, { b: 2 }] })?.logic).toBe('or');
  });

  it('returns null for what the flat builder cannot hold, and never flattens it', () => {
    expect(conditionToBuilderGroup({ $and: [{ a: 1 }, { $or: [{ b: 2 }, { account: { type: 'a' } }] }] })).toBeNull();
    expect(conditionToBuilderGroup({ $nor: [{ a: 1 }] })).toBeNull();
    expect(conditionToBuilderGroup({ a: { $weird: 1 } })).toBeNull();
    expect(conditionToBuilderGroup({ account: { type: 'a' } })).toBeNull();
  });

  it('summarises a condition in words, nested or not', () => {
    expect(describeCondition({ city: 'Paris' })).toBe('city = Paris');
    const text = describeCondition({ $and: [{ a: 1 }, { $or: [{ b: 2 }, { c: { $gt: 3 } }] }, { $not: { d: 4 } }] });
    expect(text).toContain('a = 1');
    expect(text).toContain('b = 2');
    expect(text).toContain('c > 3');
    expect(text).toMatch(/NOT/);
    expect(text).toMatch(/OR/);
  });
});

describe('withFolder', () => {
  it('adds folder=<id> to the listed object\'s reads and nothing else', async () => {
    const find = vi.fn(async (_resource: string, _params?: unknown) => ({ data: [] }));
    const ds = { find, findOne: vi.fn(function (this: unknown) { return this; }), tag: 'x' } as never;
    const scoped = withFolder(ds, 'crm_lead', 'f1') as unknown as { find: typeof find; tag: string };
    await scoped.find('crm_lead', { $top: 5 } as never);
    await scoped.find('sys_personal_view', { $top: 5 } as never);
    expect(find.mock.calls).toEqual([
      ['crm_lead', { $top: 5, folder: 'f1' }],
      ['sys_personal_view', { $top: 5 }],
    ]);
    expect(scoped.tag).toBe('x');
  });

  it('returns the data source itself for no folder', () => {
    const ds = { find: vi.fn() } as never;
    expect(withFolder(ds, 'crm_lead', undefined)).toBe(ds);
  });

  it('stamps the folder on the group-header query of the listed object only (R2)', async () => {
    const qgh = vi.fn(async (_r: string, _q: unknown, _o?: unknown) => []);
    const ds = { find: vi.fn(), queryGroupHeaders: qgh } as never;
    const scoped = withFolder(ds, 'crm_lead', 'f1') as unknown as { queryGroupHeaders: typeof qgh };
    await scoped.queryGroupHeaders('crm_lead', { groupBy: ['status'] });
    await scoped.queryGroupHeaders('other', { groupBy: ['status'] });
    expect(qgh.mock.calls).toEqual([
      ['crm_lead', { groupBy: ['status'] }, { folder: 'f1' }],
      ['other', { groupBy: ['status'] }],
    ]);
  });
});
