// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D1, FF-AC2] The shipped sets' list-folder entries, pinned: an
 * organization administrator's wildcard (`viewAllRecords`) is CLOSED for the
 * folder objects so the sharing scope of a private folder applies to them, no
 * set carries a delete bit (the owner deletes through the folder doors), and
 * the organization administrator holds `manage_list_folders`.
 *
 * The platform administrator (`admin_full_access`) deliberately keeps the
 * wildcard and so reads and deletes any user's private folder (operator ruling
 * 2026-12-11, F7); the delete door attributes that write to them.
 */
import { describe, it, expect } from 'vitest';
import { defaultPermissionSets } from './default-permission-sets.js';

const FOLDER_OBJECTS = ['sys_list_folder', 'sys_list_folder_grant', 'sys_list_folder_member'] as const;
const byName = (name: string): any => defaultPermissionSets.find((s) => s.name === name);

describe('list-folder entries of the shipped permission sets', () => {
  for (const setName of ['organization_admin', 'organization_admin_no_bypass', 'member_default']) {
    it(`${setName}: reads, creates and edits the folder objects, never deletes, no superuser bits`, () => {
      const set = byName(setName);
      expect(set, setName).toBeTruthy();
      for (const object of FOLDER_OBJECTS) {
        const entry = set.objects?.[object];
        expect(entry, `${setName}.${object}`).toBeTruthy();
        expect(entry).toMatchObject({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false });
        expect(entry.viewAllRecords).not.toBe(true);
        expect(entry.modifyAllRecords).not.toBe(true);
      }
    });
  }

  it('organization administrators (both variants) hold manage_list_folders; members do not', () => {
    expect(byName('organization_admin').systemPermissions).toContain('manage_list_folders');
    expect(byName('organization_admin_no_bypass').systemPermissions).toContain('manage_list_folders');
    expect(byName('member_default').systemPermissions ?? []).not.toContain('manage_list_folders');
  });

  it('the administrator\'s wildcard stays open for every other object, so the folder closure is the explicit entries', () => {
    const wildcard = byName('organization_admin').objects['*'];
    expect(wildcard.viewAllRecords).toBe(true);
  });
});
