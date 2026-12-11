// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D8, FF-AC11, FF1d] The at-rest form of a folder's filter is lossless
 * at any depth: `(A AND (B OR C)) AND NOT D` and deeper, `$not` over groups
 * included, saved through the data door, read back through the folder service,
 * validated against the object (a `summary` field included) and executed by the
 * engine to the same records as the plain query for the same condition.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { bootFolderHarness, member, ORG, type FolderHarness } from './list-folder-testkit.js';
import { ListFolderService } from './list-folder-service.js';
import { validateFolderFilter } from './list-folder-validation.js';

let h: FolderHarness;
afterEach(async () => { if (h) await h.close(); });

const OBJ = 'ff_fixture_account';
const ctxOf = (userId: string) => member(userId, {});

// (A AND (B OR C)) AND NOT D
const A = { type: 'a' };
const B = { region: 'eu' };
const C = { name: 'Apex' };
const D = { name: 'Beta' };
const CANONICAL = { $and: [{ $and: [A, { $or: [B, C] }] }, { $not: D }] };
// NOT over a group, a group inside a NOT inside an OR inside an AND, eight levels
const DEEP = {
  $and: [{ $or: [{ $not: { $and: [{ $or: [{ $not: { $or: [{ $and: [{ $not: { $or: [A, B] } }, C] }, D] } }, A] }, B] } }, C] }, { type: { $in: ['a', 'b', 'c'] } }],
};
const NOT_OVER_GROUP = { $not: { $or: [A, { $and: [B, C] }] } };

const ROWS = [
  { id: 'a1', name: 'Acme', type: 'a', region: 'eu', owner_id: 'alice' },
  { id: 'a2', name: 'Apex', type: 'a', region: 'na', owner_id: 'bob' },
  { id: 'b1', name: 'Beta', type: 'b', region: 'eu', owner_id: 'alice' },
  { id: 'c1', name: 'Cora', type: 'c', region: 'na', owner_id: 'carol' },
];

async function boot() {
  h = await bootFolderHarness();
  const svc = new ListFolderService({ engine: h.ql as never, expander: h.rules });
  h.enforce(svc);
  for (const r of ROWS) await h.raw(OBJ, r);
  const save = (userId: string, data: Record<string, unknown>) =>
    h.ql.insert('sys_list_folder', { organization_id: ORG, object_name: OBJ, kind: 'dynamic', label: 'F', ...data }, { context: ctxOf(userId) } as never) as Promise<any>;
  return { svc, save };
}

describe('a nested filter at rest (FF-AC11)', () => {
  for (const [name, filter] of [['(A AND (B OR C)) AND NOT D', CANONICAL], ['eight levels with $not groups', DEEP], ['$not over a group', NOT_OVER_GROUP]] as const) {
    it(`${name}: saved, read back through the row and the folder service unchanged`, async () => {
      const { svc, save } = await boot();
      const f = await save('alice', { filter });
      expect(JSON.parse((await h.row('sys_list_folder', f.id)).filter)).toEqual(filter);
      const node = (await svc.list(OBJ, ctxOf('alice'))).find((n) => n.id === f.id)!;
      expect(node.filter).toEqual(filter);
    });

    it(`${name}: the folder returns the records the query engine returns for the condition`, async () => {
      const { svc, save } = await boot();
      const f = await save('alice', { filter });
      const { condition } = await svc.compose(OBJ, f.id, ctxOf('alice'));
      const viaFolder = ((await h.ql.find(OBJ, { where: condition, orderBy: [{ field: 'id', order: 'asc' }] } as never, { context: ctxOf('alice') } as never)) as any[]).map((r) => r.id);
      const viaPlain = ((await h.ql.find(OBJ, { where: filter, orderBy: [{ field: 'id', order: 'asc' }] } as never, { context: ctxOf('alice') } as never)) as any[]).map((r) => r.id);
      expect(viaFolder).toEqual(viaPlain);
    });
  }

  it('(A AND (B OR C)) AND NOT D selects what the boolean says', async () => {
    const { svc, save } = await boot();
    const f = await save('alice', { filter: CANONICAL });
    const { condition } = await svc.compose(OBJ, f.id, ctxOf('alice'));
    const ids = ((await h.ql.find(OBJ, { where: condition, orderBy: [{ field: 'id', order: 'asc' }] } as never, { context: ctxOf('alice') } as never)) as any[]).map((r) => r.id);
    expect(ids).toEqual(['a1', 'a2']);
  });
});

describe('validation of nested groups and summary fields (FF-AC11)', () => {
  const schema = {
    fields: {
      name: { type: 'text' },
      type: { type: 'text' },
      lead_count: { type: 'summary' },
      owner: { type: 'lookup', reference: 'ff_user' },
    },
  };
  const lookup = (o: string) => (o === 'ff_obj' ? schema : o === 'ff_user' ? { fields: { name: { type: 'text' } } } : undefined);

  it('accepts a summary field at any depth, under $and / $or / $not', () => {
    const filter = { $and: [{ $or: [{ lead_count: 0 }, { $not: { $and: [{ lead_count: { $gt: 3 } }, { type: 'a' }] } }] }, { $not: { lead_count: { $lt: 0 } } }] };
    expect(validateFolderFilter(filter, 'ff_obj', lookup)).toEqual([]);
  });

  it('refuses an unknown field buried inside $not inside $or, by name', () => {
    const issues = validateFolderFilter({ $and: [{ type: 'a' }, { $or: [{ $not: { nope: 1 } }] }] }, 'ff_obj', lookup);
    expect(issues.map((i) => i.field)).toEqual(['nope']);
  });
});
