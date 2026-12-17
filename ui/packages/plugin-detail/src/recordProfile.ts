/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0168 D10 — the read behind a compact record profile entry
 * (`display: 'profile'`).
 *
 * The profile is read from the page record, which the record page reads with
 * every reference the reader may read expanded (the same read D1b's paths use),
 * under the reader's permissions: an unreadable reference is `refused` (never a
 * name, never an image URL, never the id), an empty one is `empty`.
 */

import { getRecordDisplayName, resolveNameField } from '@object-ui/core';
import type { DetailViewFieldProfile } from '@object-ui/types';
import { referenceTargetOf, type PathPermissions } from './referencePath';

type ObjectFields = Record<string, any> | undefined;

export type ProfileRead =
  | { status: 'ok'; profile: DetailViewFieldProfile }
  | { status: 'empty' }
  | { status: 'refused' }
  /** The field is neither a single-value reference nor the title field: drawn as an ordinary field. */
  | { status: 'invalid' };

/** The image URL a stored `image` / `avatar` value stands for, or `undefined`. */
export function profileImageUrl(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v === 'string') return v.trim() === '' ? undefined : v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const key of ['url', 'src', 'href']) {
      const candidate = o[key];
      if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
    }
  }
  return undefined;
}

/** Up to two initials of a display name (first letters of its first two words). */
export function profileInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? [words[0]] : [words[0], words[1]];
  return letters.map((w) => [...w][0]!.toUpperCase()).join('');
}

const isEmptyValue = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * The subtitle values of one profiled record: only the fields the reader may
 * read, only the ones that hold a value. A subtitle field the reader may not
 * read is left out, never drawn as a value.
 */
function readSubtitles(
  subtitleFields: readonly string[],
  row: Record<string, unknown>,
  objectName: string,
  schemaFields: ObjectFields,
  perms: PathPermissions,
): DetailViewFieldProfile['subtitles'] {
  const out: DetailViewFieldProfile['subtitles'] = [];
  for (const name of subtitleFields.slice(0, 3)) {
    if (!perms.checkField(objectName, name, 'read')) continue;
    const value = row[name];
    if (isEmptyValue(value)) continue;
    out.push({ name, value, field: schemaFields?.[name] });
  }
  return out;
}

/**
 * Read one profile entry.
 *
 * - `field` is the bound object's title field (ADR-0079): the page record's own
 *   profile (its `imageField`, its name, its own subtitle fields).
 * - `field` is a single-value reference: the referenced record's profile, from
 *   the expanded reference on the page record.
 * - anything else is `invalid` (the lint refuses it at authoring time).
 */
export function readRecordProfile(args: {
  field: string;
  subtitleFields?: readonly string[];
  record: Record<string, unknown> | null | undefined;
  objectName: string;
  objectSchema: Record<string, any> | undefined;
  /** Schemas of the objects references point at, by object name (best effort until read). */
  targetSchemas: Record<string, any>;
  perms: PathPermissions;
}): ProfileRead {
  const { field, record, objectName, objectSchema, targetSchemas, perms } = args;
  const subtitleFields = args.subtitleFields ?? [];
  const fields: ObjectFields = objectSchema?.fields;

  const target = referenceTargetOf(fields?.[field]);
  if (target) {
    if (objectName && !perms.checkField(objectName, field, 'read')) return { status: 'refused' };
    const raw = record?.[field];
    if (isEmptyValue(raw)) return { status: 'empty' };
    if (!perms.can(target, 'read')) return { status: 'refused' };
    // Set but unexpanded (a bare id): the read could not resolve the row.
    if (typeof raw !== 'object' || Array.isArray(raw)) return { status: 'refused' };
    const row = raw as Record<string, unknown>;
    const schema = targetSchemas[target];
    const nameKey = resolveNameField(schema);
    if (nameKey && !perms.checkField(target, nameKey, 'read')) return { status: 'refused' };
    const imageKey = typeof schema?.imageField === 'string' ? schema.imageField : undefined;
    const imageUrl = imageKey && perms.checkField(target, imageKey, 'read') ? profileImageUrl(row[imageKey]) : undefined;
    const id = row.id ?? row._id;
    return {
      status: 'ok',
      profile: {
        objectName: target,
        recordId: typeof id === 'string' || typeof id === 'number' ? id : undefined,
        name: getRecordDisplayName(schema, row),
        ...(imageUrl ? { imageUrl } : {}),
        subtitles: readSubtitles(subtitleFields, row, target, schema?.fields, perms),
      },
    };
  }

  if (objectSchema && field === resolveNameField(objectSchema)) {
    if (objectName && !perms.checkField(objectName, field, 'read')) return { status: 'refused' };
    if (isEmptyValue(record?.[field])) return { status: 'empty' };
    const row = (record ?? {}) as Record<string, unknown>;
    const imageKey = typeof objectSchema.imageField === 'string' ? objectSchema.imageField : undefined;
    const imageUrl = imageKey && perms.checkField(objectName, imageKey, 'read') ? profileImageUrl(row[imageKey]) : undefined;
    const id = row.id ?? row._id;
    return {
      status: 'ok',
      profile: {
        objectName,
        recordId: typeof id === 'string' || typeof id === 'number' ? id : undefined,
        own: true,
        name: getRecordDisplayName(objectSchema, row),
        ...(imageUrl ? { imageUrl } : {}),
        subtitles: readSubtitles(subtitleFields, row, objectName, fields, perms),
      },
    };
  }

  return { status: 'invalid' };
}

/** The reference targets a section list's profile entries read, for the schema fetch. */
export function collectProfileTargets(
  sections: ReadonlyArray<{ fields?: ReadonlyArray<unknown> } | null | undefined> | undefined,
  objectFields: ObjectFields,
): string[] {
  const out = new Set<string>();
  for (const section of sections ?? []) {
    for (const item of section?.fields ?? []) {
      if (!item || typeof item !== 'object') continue;
      const e = item as { field?: unknown; display?: unknown };
      if (e.display !== 'profile' || typeof e.field !== 'string') continue;
      const target = referenceTargetOf(objectFields?.[e.field]);
      if (target) out.add(target);
    }
  }
  return [...out].sort();
}
