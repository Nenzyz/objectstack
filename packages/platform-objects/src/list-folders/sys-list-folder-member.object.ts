// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_list_folder_member — one hand-picked record of a STATIC list folder
 * (ADR-0159 D1, D6; FF1c0).
 *
 * A member row names a record by the ADR-0052 §5 pointer pair
 * (`object_name`, `record_id`, text on both halves) and a folder by `folder`, a
 * TEXT pointer: a `sys_list_folder` id, or the `pkg:` key of a folder a package
 * declares (D5). Because it is text there is no foreign-key cascade, so
 * plugin-sharing's hooks delete a folder's members with the folder, a purged
 * record's members with the record, and a boot sweep reclaims the rest.
 *
 * **A member row grants nothing on the record.** Listing a static folder ANDs
 * the engine-internal `FolderMemberIds` leaf (spec `folder-member-ids.ts`) into
 * the read, beside the object's own row-level security and sharing scope, so a
 * record the caller cannot read through the plain list is never listed by a
 * folder. The leaf's subquery carries the reader's organization fence on this
 * table (`organization_id`, ADR-0131, operator ruling Q1).
 *
 * Row scope: the folder's owner (`owner_id` is stamped from the folder when the
 * row is saved, so the scope is a plain column match, as for a grant). A holder
 * of `edit` on the folder adds and removes members through the folder doors
 * (`POST` and `DELETE /api/v1/list-folders/:id/members`), which write as a
 * system context held inside the folder's organization after judging the
 * caller's access; a read-only grantee has no door.
 *
 * @namespace sys
 */
export const SysListFolderMember = ObjectSchema.create({
  name: 'sys_list_folder_member',
  label: 'List Folder Member',
  pluralLabel: 'List Folder Members',
  icon: 'list-checks',
  isSystem: true,
  managedBy: 'system-data',
  description: 'A hand-picked record of a static list folder.',
  nameField: 'record_id',
  highlightFields: ['folder', 'object_name', 'record_id'],
  access: { default: 'private' },
  defaultRowScope: {
    name: 'sys_list_folder_member_owner',
    operation: 'all',
    using: 'owner_id == current_user.id',
  },

  fields: {
    id: Field.text({ label: 'Member ID', required: true, readonly: true }),
    created_at: Field.datetime({ label: 'Created At', defaultValue: 'NOW()', readonly: true }),
    updated_at: Field.datetime({ label: 'Updated At', defaultValue: 'NOW()', readonly: true }),

    // TEXT, not a lookup: a declared folder's key (`pkg:...`) is not a row (D1).
    folder: Field.text({ label: 'Folder', required: true, maxLength: 255 }),
    owner_id: Field.text({
      label: 'Folder Owner',
      required: false,
      maxLength: 255,
      readonly: true,
      description: 'The folder owner, stamped when the member is saved. The row scope matches on it.',
    }),
    object_name: Field.text({ label: 'Object', required: true, maxLength: 255 }),
    record_id: Field.text({ label: 'Record', required: true, maxLength: 255 }),
  },

  indexes: [
    // One membership per record, and the index the FolderMemberIds subquery uses (ADR-0159 D6 risk 4).
    { fields: ['folder', 'object_name', 'record_id'], unique: 'organization' },
    // The purge cascade asks "which folders hold this record".
    { fields: ['object_name', 'record_id'], unique: false },
  ],

  enable: { trackHistory: false, searchable: false, apiEnabled: true },
});
