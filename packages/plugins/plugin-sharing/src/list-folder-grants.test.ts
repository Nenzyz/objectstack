// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D3, FF-AC3: folder grants materialise into `list_folder` shares and
 * stay correct as team, position and business-unit membership move.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { bootFolderHarness, member, SYSTEM, ORG, type FolderHarness } from './list-folder-testkit.js';
import { bindRecipientMembershipRecompute, unbindRecipientMembershipRecompute } from './recipient-membership-recompute.js';
import { bindBusinessUnitTreeRecompute, unbindBusinessUnitTreeRecompute, pendingFolderTreeRegrants } from './bu-tree-recompute.js';
import { ruleRegrantQueue } from './rule-hooks.js';

let h: FolderHarness;
afterEach(async () => {
  if (h) {
    unbindRecipientMembershipRecompute(h.ql as never);
    unbindBusinessUnitTreeRecompute(h.ql as never);
    await ruleRegrantQueue.whenIdle();
    await h.close();
  }
});

async function boot() {
  h = await bootFolderHarness();
  await h.raw('sys_list_folder', { id: 'f1', owner_id: 'alice', object_name: 'ff_fixture_account', label: 'Open', kind: 'dynamic', filter: JSON.stringify({ type: 'a' }) });
  bindRecipientMembershipRecompute(h.ql as never, h.rules as never, undefined, undefined, h.grants);
  bindBusinessUnitTreeRecompute(h.ql as never, h.rules as never, undefined, undefined, h.grants);
  const grant = async (id: string, principal_type: string, principal: string, access = 'read', folder = 'f1') => {
    await h.raw('sys_list_folder_grant', { id, folder, owner_id: 'alice', principal_type, principal, access });
    return h.grants.reconcileGrant(id);
  };
  return { grant };
}

describe('folder grant materialiser (ADR-0159 D3)', () => {
  it('a team grant reaches the team except the owner; the shares are list_folder rows', async () => {
    const { grant } = await boot();
    const r = await grant('g_team', 'team', 'team_sales');
    expect(r.grantsCreated).toBe(1);
    expect(await h.sharesOn('f1')).toEqual(['bob:read']);
    const rows = (await h.driver.find('sys_record_share', {} as never)) as any[];
    expect(rows[0]).toMatchObject({ source: 'list_folder', source_id: 'g_team', object_name: 'sys_list_folder', recipient_type: 'user' });
  });

  it('bob reads the folder through the share; carol does not; the owner keeps it', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales');
    expect(await h.readableFolders('bob')).toEqual(['f1']);
    expect(await h.readableFolders('carol')).toEqual([]);
    expect(await h.readableFolders('alice')).toEqual(['f1']);
  });

  it('a read share cannot edit; an edit share edits but never deletes (ADR-0111 D3)', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales', 'read');
    await grant('g_pos', 'position', 'supervisor', 'edit');
    expect(await h.sharing.canEdit('sys_list_folder', 'f1', member('bob'))).toBe(false);
    expect(await h.sharing.canEdit('sys_list_folder', 'f1', member('dave'))).toBe(true);
    expect(await h.sharing.canDelete('sys_list_folder', 'f1', member('dave'))).toBe(false);
    expect(await h.sharing.canDelete('sys_list_folder', 'f1', member('alice'))).toBe(true);
  });

  it('changing the level updates the share; deleting the grant withdraws it', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales', 'read');
    await h.driver.update('sys_list_folder_grant', 'g_team', { access: 'edit' } as never);
    const r = await h.grants.reconcileGrant('g_team');
    expect(r.grantsUpdated).toBe(1);
    expect(await h.sharesOn('f1')).toEqual(['bob:edit']);
    await h.driver.delete('sys_list_folder_grant', 'g_team' as never);
    await h.grants.reconcileGrant('g_team');
    expect(await h.sharesOn('f1')).toEqual([]);
    expect(await h.readableFolders('bob')).toEqual([]);
  });

  it('a unit_and_subordinates grant on the root reaches carol two levels down (FF-AC3)', async () => {
    const { grant } = await boot();
    await grant('g_root', 'unit_and_subordinates', 'bu_root');
    expect(await h.sharesOn('f1')).toEqual(['bob:read', 'carol:read', 'dave:read']);
  });

  it('a business_unit grant reaches that unit only, no subtree', async () => {
    const { grant } = await boot();
    await grant('g_bu', 'business_unit', 'bu_root');
    expect(await h.sharesOn('f1')).toEqual(['bob:read', 'dave:read']);
  });
});

describe('membership moves recompute folder grants (ADR-0159 D3, FF-AC3)', () => {
  it('team: adding a member gains the folder, removing loses it before the write returns', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales');
    expect(await h.readableFolders('carol')).toEqual([]);
    await h.ql.insert('sys_team_member', { id: 'tm_carol2', organization_id: ORG, team_id: 'team_sales', user_id: 'carol' }, { context: SYSTEM } as never);
    expect(await h.readableFolders('carol')).toEqual(['f1']);
    await h.ql.delete('sys_team_member', { where: { id: 'tm_bob' }, context: SYSTEM } as never);
    expect(await h.readableFolders('bob')).toEqual([]);
  });

  it('position: assign gains, unassign loses', async () => {
    const { grant } = await boot();
    await grant('g_pos', 'position', 'supervisor', 'edit');
    expect(await h.sharesOn('f1')).toEqual(['dave:edit']);
    await h.ql.insert('sys_user_position', { id: 'up_bob', organization_id: ORG, user_id: 'bob', position: 'supervisor' }, { context: SYSTEM } as never);
    expect(await h.sharesOn('f1')).toEqual(['bob:edit', 'dave:edit']);
    await h.ql.delete('sys_user_position', { where: { id: 'up_dave' }, context: SYSTEM } as never);
    expect(await h.sharesOn('f1')).toEqual(['bob:edit']);
  });

  it('business unit: moving a member out loses at once; moving one in gains after the queue drains', async () => {
    const { grant } = await boot();
    await grant('g_bu', 'business_unit', 'bu_west');
    expect(await h.sharesOn('f1')).toEqual(['carol:read']);
    // bob joins bu_west: gain after the queue drains.
    await h.ql.insert('sys_business_unit_member', { id: 'bum_bob_w', organization_id: ORG, business_unit_id: 'bu_west', user_id: 'bob' }, { context: SYSTEM } as never);
    await ruleRegrantQueue.whenIdle();
    expect(await h.sharesOn('f1')).toEqual(['bob:read', 'carol:read']);
    // carol leaves: the loss is immediate (no drain needed).
    await h.ql.delete('sys_business_unit_member', { where: { id: 'bum_carol' }, context: SYSTEM } as never);
    expect(await h.sharesOn('f1')).toEqual(['bob:read']);
  });

  it('business unit re-parent moves a unit_and_subordinates grant: loss immediate, gain queued', async () => {
    const { grant } = await boot();
    await grant('g_sub', 'unit_and_subordinates', 'bu_field');
    expect(await h.sharesOn('f1')).toEqual(['carol:read']);
    await h.ql.update('sys_business_unit', { parent_business_unit_id: 'bu_root' }, { where: { id: 'bu_west' }, context: SYSTEM } as never);
    // bu_west moved out from under bu_field: carol's share is withdrawn before the write returns.
    expect(await h.sharesOn('f1')).toEqual([]);
    await h.ql.update('sys_business_unit', { parent_business_unit_id: 'bu_field' }, { where: { id: 'bu_west' }, context: SYSTEM } as never);
    await ruleRegrantQueue.whenIdle();
    expect(pendingFolderTreeRegrants()).toBe(0);
    expect(await h.sharesOn('f1')).toEqual(['carol:read']);
  });

  it('a membership write that names no grant reads no folder grants of other recipients', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales');
    const finds: string[] = [];
    const orig = h.ql.find.bind(h.ql);
    (h.ql as any).find = async (object: string, opts: any) => { finds.push(`${object}:${JSON.stringify(opts?.where ?? {})}`); return orig(object, opts); };
    await h.ql.insert('sys_team_member', { id: 'tm_x', organization_id: ORG, team_id: 'team_other', user_id: 'dave' }, { context: SYSTEM } as never);
    const grantReads = finds.filter((f) => f.startsWith('sys_list_folder_grant:'));
    // The read is narrowed to the written recipient, never a scan of every grant.
    expect(grantReads.every((f) => f.includes('team_other'))).toBe(true);
  });
});

describe('scale (ADR-0159 D3)', () => {
  it('a folder with 1,500 grants (past the rule cap) recomputes fully', async () => {
    await boot();
    for (let i = 0; i < 1500; i++) {
      await h.raw('sys_list_folder_grant', { id: `gu_${i}`, folder: 'f1', owner_id: 'alice', principal_type: 'user', principal: `u${i}`, access: 'read' });
    }
    await h.grants.reconcileAll();
    expect((await h.sharesOn('f1')).length).toBe(1500);
    // one more user-grant, then a full pass keeps all of them
    await h.grants.reconcileAll();
    expect((await h.sharesOn('f1')).length).toBe(1500);
  }, 120_000);

  it('editing a folder does not iterate other folders\' grants: grants are read by folder id only', async () => {
    await boot();
    await h.raw('sys_list_folder', { id: 'f2', owner_id: 'alice', object_name: 'ff_fixture_account', label: 'Other', kind: 'dynamic', filter: JSON.stringify({ type: 'b' }) });
    await h.raw('sys_list_folder_grant', { id: 'gf2', folder: 'f2', owner_id: 'alice', principal_type: 'team', principal: 'team_sales', access: 'read' });
    await h.grants.reconcileGrant('gf2');
    const reads: string[] = [];
    const orig = h.ql.find.bind(h.ql);
    (h.ql as any).find = async (object: string, opts: any) => { if (object === 'sys_list_folder_grant') reads.push(JSON.stringify(opts?.where ?? {})); return orig(object, opts); };
    await h.grants.reconcileGrant('gf2');
    expect(reads).toEqual([JSON.stringify({ id: 'gf2' })]);
  });
});

describe('sweep (ADR-0159 D3)', () => {
  it('removes list_folder shares whose grant is gone and keeps live ones', async () => {
    const { grant } = await boot();
    await grant('g_team', 'team', 'team_sales');
    await h.driver.create('sys_record_share', { id: 's_orphan', organization_id: ORG, object_name: 'sys_list_folder', record_id: 'f1', recipient_type: 'user', recipient_id: 'zed', access_level: 'read', source: 'list_folder', source_id: 'g_gone' } as never);
    expect(await h.grants.sweepOrphans()).toBe(1);
    expect(await h.sharesOn('f1')).toEqual(['bob:read']);
  });
});
