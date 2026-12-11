// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D6 (FF1c) — the pure half of static folder membership in the
 * console: which folders may take hand-picked records, and what the member
 * doors are called with.
 *
 * WHAT IS PINNED.
 *  - A folder takes members only when it is static AND the server listed
 *    `members` for the reader (owner, or an `edit` grantee). A read-only
 *    grantee's folder, a dynamic folder and a declared read-only folder do not.
 *  - The "Add to folder" targets are those folders, in label order.
 *  - The member doors' paths and bodies: add and remove are POSTs naming
 *    `record_ids`; ids are distinct and non-empty.
 */

import { describe, it, expect } from 'vitest';
import { folderTakesMembers, memberTargets, memberDoor, type ListFolder } from './listFolders.js';

const folder = (over: Partial<ListFolder> & { id: string; label: string }): ListFolder => ({
  parent: null, kind: 'dynamic', declared: false, access: 'owner', actions: [], favorite: false, ...over,
});

describe('FF-AC9 — which folders take members', () => {
  const picked = folder({ id: 'a', label: 'Picked', kind: 'static', actions: ['rename', 'members'] });
  const readOnly = folder({ id: 'b', label: 'Team picks', kind: 'static', access: 'read', actions: ['copy'] });
  const dynamicOwned = folder({ id: 'c', label: 'Paris', kind: 'dynamic', actions: ['rename', 'members'] });
  const editGrantee = folder({ id: 'd', label: 'Alpha', kind: 'static', access: 'edit', actions: ['members'] });

  it('needs a static folder with `members` listed for the reader', () => {
    expect(folderTakesMembers(picked)).toBe(true);
    expect(folderTakesMembers(editGrantee)).toBe(true);
    expect(folderTakesMembers(readOnly)).toBe(false);
    // Even if a server listed `members` on a dynamic folder, the console never offers it.
    expect(folderTakesMembers(dynamicOwned)).toBe(false);
  });

  it('memberTargets lists only those folders, in label order', () => {
    expect(memberTargets([picked, readOnly, dynamicOwned, editGrantee]).map((f) => f.id)).toEqual(['d', 'a']);
    expect(memberTargets([readOnly, dynamicOwned])).toEqual([]);
  });
});

describe('FF-AC10 — the member doors', () => {
  it('names the add, remove and list doors of one folder', () => {
    expect(memberDoor('f 1', 'add', ['r1', 'r1', 'r2', ''])).toEqual({
      path: '/f%201/members', method: 'POST', body: { record_ids: ['r1', 'r2'] },
    });
    expect(memberDoor('f1', 'remove', ['r1'])).toEqual({
      path: '/f1/members/remove', method: 'POST', body: { record_ids: ['r1'] },
    });
  });
});
