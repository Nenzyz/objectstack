// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { LIST_FOLDER_ACCESS_LEVELS, LIST_FOLDER_PRINCIPAL_TYPES } from '@objectstack/spec/ui';

/**
 * sys_list_folder_grant — who a folder is shared with (ADR-0159 D1, D3).
 *
 * A grant names a principal (a user, team, business unit, a unit with its
 * subordinates, or a position) and a level (`read` or `edit`; never delete,
 * ADR-0159 D9 Cut 2). plugin-sharing's folder-grant materialiser expands it
 * into per-user `sys_record_share` rows of source `list_folder` and keeps them
 * correct as team, position and unit membership move (D3).
 *
 * Row scope: the folder's owner reads and writes its grants; a plain reader of
 * a folder cannot read its grant list. `owner_id` is stamped from the folder
 * when the grant is saved, so the scope is a plain column match.
 *
 * @namespace sys
 */
export const SysListFolderGrant = ObjectSchema.create({
  name: 'sys_list_folder_grant',
  label: 'List Folder Grant',
  pluralLabel: 'List Folder Grants',
  icon: 'users',
  isSystem: true,
  managedBy: 'system-data',
  description: 'Who a list folder is shared with, and at what level.',
  nameField: 'principal',
  highlightFields: ['folder', 'principal_type', 'principal', 'access'],
  access: { default: 'private' },
  defaultRowScope: {
    name: 'sys_list_folder_grant_owner',
    operation: 'all',
    using: 'owner_id == current_user.id',
  },

  fields: {
    id: Field.text({ label: 'Grant ID', required: true, readonly: true }),
    created_at: Field.datetime({ label: 'Created At', defaultValue: 'NOW()', readonly: true }),
    updated_at: Field.datetime({ label: 'Updated At', defaultValue: 'NOW()', readonly: true }),

    // A folder's grants go with it (the cascade runs the grant's own delete hooks, which withdraw its shares).
    folder: Field.lookup('sys_list_folder', { label: 'Folder', required: true, deleteBehavior: 'cascade' }),
    owner_id: Field.text({
      label: 'Folder Owner',
      required: false,
      maxLength: 255,
      readonly: true,
      description: 'The folder owner, stamped when the grant is saved. The row scope matches on it.',
    }),
    principal_type: Field.select([...LIST_FOLDER_PRINCIPAL_TYPES], { label: 'Principal Type', required: true }),
    principal: Field.text({ label: 'Principal', required: true, maxLength: 255 }),
    access: Field.select([...LIST_FOLDER_ACCESS_LEVELS], { label: 'Access', required: true, defaultValue: 'read' }),
  },

  indexes: [
    // The recompute asks "which grants name this recipient" (ADR-0159 D3).
    { fields: ['principal_type', 'principal'], unique: false },
    { fields: ['folder'], unique: false },
  ],

  enable: { trackHistory: false, searchable: false, apiEnabled: true },
});
