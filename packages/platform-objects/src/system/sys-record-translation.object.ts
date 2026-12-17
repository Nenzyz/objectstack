// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field, RECORD_TRANSLATION_FIELDS } from '@objectstack/spec/data';

/**
 * sys_record_translation: the per-locale values of `translatable` fields
 * (ADR-0169 D2).
 *
 * A `translatable` text field keeps its value in the stack's base data locale
 * in its own column; every other supported locale's value is one row here, keyed
 * by (object, record, field, locale). The engine's `find` / `findOne` overlay the
 * reader's locale from this store, and its write path writes it.
 *
 * ## Fields
 *
 * Built from `RECORD_TRANSLATION_FIELDS` (`@objectstack/spec/data`), plus the
 * tenant column below; `plugin.test.ts` pins each entry equal to the spec's, so
 * the table and the contract cannot drift. Every field is read-only.
 *
 * ## Writers and readers
 *
 * `managedBy: 'engine-owned'`: the engine is the only writer and reader, raw
 * through this object's driver inside the record write's own unit of work
 * (`@objectstack/objectql`, `record-translation.ts`), never through
 * `engine.insert`, so no hook, audit mirror or activity row fires for the store
 * itself; the record's own write is what the audit records. ⛔ No generic
 * data-API method: a translation is the record's data, readable exactly when the
 * caller may read that field of that record, and the engine applies that.
 *
 * ## Tenancy and lifecycle
 *
 * A translation carries its record's organization; a deployment-level record's
 * translations carry none. The tenant column cascades with the organization.
 * Deleting a record deletes its translations in the same unit of work; the
 * recycle-bin snapshot carries them and a restore re-inserts them.
 *
 * Registered by `PlatformObjectsPlugin` (`../plugin.ts`).
 *
 * @namespace sys
 */
export const SysRecordTranslation = ObjectSchema.create({
  name: 'sys_record_translation', // RECORD_TRANSLATION_OBJECT; a literal, so the source scans can attribute this declaration
  label: 'Record Translation',
  pluralLabel: 'Record Translations',
  icon: 'languages',
  isSystem: true,
  managedBy: 'engine-owned',
  access: { default: 'private' },
  description:
    'One row per translated value of a translatable field: the value of one record\'s field in one supported locale. The field\'s own column holds the base data locale.',
  nameField: 'record_id', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['object_name', 'record_id', 'field_name', 'locale'],

  fields: {
    // One entry per key of RECORD_TRANSLATION_FIELDS, each spelled through its
    // builder (see sys-recycle-bin.object.ts for why a spread is not used).
    id: Field.text({ ...RECORD_TRANSLATION_FIELDS.id }),
    object_name: Field.text({ ...RECORD_TRANSLATION_FIELDS.object_name, maxLength: 255 }),
    record_id: Field.text({ ...RECORD_TRANSLATION_FIELDS.record_id, maxLength: 255 }),
    field_name: Field.text({ ...RECORD_TRANSLATION_FIELDS.field_name, maxLength: 255 }),
    locale: Field.text({ ...RECORD_TRANSLATION_FIELDS.locale, maxLength: 35 }),
    value: Field.textarea({ ...RECORD_TRANSLATION_FIELDS.value }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      readonly: true,
      deleteBehavior: 'cascade',
      description: 'The organization whose record the translation belongs to. Deleting the organization deletes its translations.',
    }),
  },

  indexes: [
    // One translation per (tenant, record, field, locale): the store's key.
    // `organization` scope: the driver prepends the NULL-safe organization key
    // part (ADR-0120), so a deployment-level record's translations stay unique.
    { fields: ['object_name', 'record_id', 'field_name', 'locale'], unique: 'organization' },
    // The overlay's access path: the translations of one object's page of
    // records in one locale.
    { fields: ['object_name', 'locale', 'record_id'], unique: false },
  ],

  enable: {
    trackHistory: false,
    searchable: false,
    apiEnabled: false,
    apiMethods: [],
  },
});
