// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_list_folder_override — an administrator's hide or relabel of a DECLARED
 * folder (ADR-0159 D5).
 *
 * One row per declared folder per organization. It has no filter column on
 * purpose: "an administrator never edits a declared filter" is enforced by the
 * schema, not by a rule. The folder service applies these rows when it forms
 * the union: a hidden folder is absent from the tree and answers 404 on
 * `folder=`; a label override replaces the translated label. A row naming an id
 * no package declares is ignored and swept at boot. Writable only by a holder
 * of `manage_list_folders`.
 *
 * @namespace sys
 */
export const SysListFolderOverride = ObjectSchema.create({
  name: 'sys_list_folder_override',
  label: 'List Folder Override',
  pluralLabel: 'List Folder Overrides',
  icon: 'eye-off',
  isSystem: true,
  managedBy: 'system-data',
  description: 'An administrator hides or relabels a folder a package declares.',
  nameField: 'folder',
  highlightFields: ['folder', 'hidden', 'label_override'],
  access: { default: 'private' },

  fields: {
    id: Field.text({ label: 'Override ID', required: true, readonly: true }),
    created_at: Field.datetime({ label: 'Created At', defaultValue: 'NOW()', readonly: true }),
    updated_at: Field.datetime({ label: 'Updated At', defaultValue: 'NOW()', readonly: true }),

    folder: Field.text({
      label: 'Declared Folder',
      required: true,
      maxLength: 512,
      description: 'The declared folder id (`pkg:<package>:<object>:<key>`).',
    }),
    hidden: Field.boolean({ label: 'Hidden', defaultValue: false }),
    label_override: Field.text({ label: 'Label Override', required: false, maxLength: 255 }),
  },

  // One row per declared folder per organization.
  indexes: [{ fields: ['folder'], unique: 'organization' }],

  enable: { trackHistory: false, searchable: false, apiEnabled: true },
});
