// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_list_folder — a user's saved list folder (ADR-0159 D1).
 *
 * One object for both kinds Creatio calls folders: a `dynamic` folder is a
 * saved filter (a `FilterCondition`, evaluated at read time); a `static`
 * folder is a hand-picked list (its members are `sys_list_folder_member`,
 * FF1c). Folders nest through `parent`. "Save as folder" from a filter, and
 * "Share my view" from a personal view, both create a dynamic folder (ADR-0159
 * D9 Cut 1); `sys_personal_view` is unchanged.
 *
 * Private until shared: the sharing model is `private` (the owner, plus
 * whoever a `sys_record_share` row of source `list_folder` names), so a folder
 * is read through the same scope as any private owner-scoped record
 * (ADR-0111). A package's declared folders are NOT rows of this object
 * (ADR-0159 D5); the folder service serves the union.
 *
 * @namespace sys
 */
export const SysListFolder = ObjectSchema.create({
  name: 'sys_list_folder',
  label: 'List Folder',
  pluralLabel: 'List Folders',
  icon: 'folder',
  isSystem: true,
  // [ADR-0103] User-writable data on a platform-defined schema.
  managedBy: 'system-data',
  description: 'A saved list folder of one object: a saved filter (dynamic) or a hand-picked list (static). Private to its owner until shared.',
  nameField: 'label',
  highlightFields: ['object_name', 'kind', 'parent'],

  // [ADR-0066 D2] Not reachable through a plain wildcard grant; the member
  // baseline names it explicitly, and an organization administrator is closed
  // out of other users' folders by an explicit entry (FF-AC2).
  access: { default: 'private' },
  // [ADR-0159 D1] Owner-scoped read and write through the sharing service,
  // widened by `list_folder` share rows (read, edit; never delete — ADR-0111 D3).
  sharingModel: 'private',

  fields: {
    id: Field.text({ label: 'Folder ID', required: true, readonly: true }),
    created_at: Field.datetime({ label: 'Created At', defaultValue: 'NOW()', readonly: true }),
    updated_at: Field.datetime({ label: 'Updated At', defaultValue: 'NOW()', readonly: true }),

    owner_id: Field.lookup('sys_user', {
      label: 'Owner',
      required: true,
      description: 'The user who created the folder. Fixed when the folder is saved.',
    }),

    object_name: Field.text({
      label: 'Object',
      required: true,
      maxLength: 255,
      description: 'The object this folder lists (its machine name).',
    }),

    label: Field.text({ label: 'Name', required: true, maxLength: 255 }),
    description: Field.text({ label: 'Description', required: false, maxLength: 1000 }),

    parent: Field.text({
      label: 'Parent Folder',
      required: false,
      maxLength: 255,
      description: 'The id of the parent folder: a folder of this object, or a declared folder (`pkg:…`). No cycle.',
    }),

    kind: Field.select(['dynamic', 'static'], {
      label: 'Kind',
      required: true,
      defaultValue: 'dynamic',
      description: 'dynamic: a saved filter evaluated at read time. static: hand-picked records.',
    }),

    filter: Field.json({
      label: 'Filter',
      required: false,
      description: 'A FilterCondition (nests to any depth). Dynamic folders only.',
    }),

    view_config: Field.json({
      label: 'View Configuration',
      required: false,
      description: 'Optional columns and sort the folder opens with.',
    }),
  },

  indexes: [
    { fields: ['object_name', 'owner_id'], unique: false },
    { fields: ['parent'], unique: false },
  ],

  enable: {
    trackHistory: false,
    searchable: false,
    apiEnabled: true,
  },
});
