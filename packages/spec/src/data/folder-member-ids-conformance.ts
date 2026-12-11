// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6] The conformance case-set for the `FolderMemberIds` leaf: ONE
 * fixture and ONE list of cases that every evaluating driver (memory, SQLite,
 * Postgres) runs, and that a refusing driver answers with the refusal
 * envelope. A driver evaluates the leaf exactly or refuses it; it never answers
 * a different set.
 *
 * The fixture is a `fmi_contact` object of six rows in `org_a`, the folder
 * member table, and member rows chosen to catch the wrong set each way a
 * compiler can get it wrong: a member row of ANOTHER organization (the tenant
 * wall), a member row of another object name, a member row of another folder,
 * a member row with an empty record id, and an empty folder.
 */

import { FolderMemberIds } from './folder-member-ids';

export const FOLDER_MEMBER_CONTACT_OBJECT = 'fmi_contact';
export const FOLDER_MEMBER_TABLE = 'sys_list_folder_member';

/** The reader every case names. */
export const FOLDER_MEMBER_READER = 'user_reader';

export const FOLDER_MEMBER_CONTACT_ROWS: ReadonlyArray<Record<string, unknown>> = Object.freeze([
  { id: 'c1', name: 'Ada', organization_id: 'org_a' },
  { id: 'c2', name: 'Bob', organization_id: 'org_a' },
  { id: 'c3', name: 'Cyd', organization_id: 'org_a' },
  { id: 'c4', name: 'Dee', organization_id: 'org_a' },
  { id: 'c5', name: 'Eve', organization_id: 'org_a' },
  { id: 'c6', name: 'Fay', organization_id: 'org_a' },
]);

export const FOLDER_MEMBER_ROWS: ReadonlyArray<Record<string, unknown>> = Object.freeze([
  { id: 'm1', folder: 'f1', object_name: FOLDER_MEMBER_CONTACT_OBJECT, record_id: 'c1', organization_id: 'org_a' },
  { id: 'm2', folder: 'f1', object_name: FOLDER_MEMBER_CONTACT_OBJECT, record_id: 'c3', organization_id: 'org_a' },
  // The tenant wall: a member row stamped with ANOTHER organization is never read by an org_a reader.
  { id: 'm3', folder: 'f1', object_name: FOLDER_MEMBER_CONTACT_OBJECT, record_id: 'c2', organization_id: 'org_b' },
  // Another object name: the same record id under another object is not a member of this one.
  { id: 'm4', folder: 'f1', object_name: 'fmi_other', record_id: 'c4', organization_id: 'org_a' },
  // Another folder.
  { id: 'm5', folder: 'f2', object_name: FOLDER_MEMBER_CONTACT_OBJECT, record_id: 'c5', organization_id: 'org_a' },
  // An empty record id never matches anything.
  { id: 'm6', folder: 'f1', object_name: FOLDER_MEMBER_CONTACT_OBJECT, record_id: '', organization_id: 'org_a' },
]);

const leaf = (folder: string) =>
  FolderMemberIds.of({ object: FOLDER_MEMBER_CONTACT_OBJECT, folder, reader: FOLDER_MEMBER_READER });

export interface FolderMemberIdsCase {
  readonly name: string;
  /** The `where` handed to the driver. */
  readonly where: () => unknown;
  /** The ids the read answers, sorted. */
  readonly expected: readonly string[];
  /**
   * What a driver that owes NO tenant wall answers (the memory driver refuses a
   * tenant-scoped call): the organization-b member row m3 counts there, as it is
   * a row of that driver's own table. Absent when the walls give the same answer.
   */
  readonly expectedUnwalled?: readonly string[];
  readonly note: string;
  /** The read's options: the tenant the outer read is scoped to, where a driver applies one. */
  readonly tenantId?: string;
}

export const FOLDER_MEMBER_IDS_CASES: readonly FolderMemberIdsCase[] = Object.freeze([
  {
    name: 'the members of the folder, and only them',
    where: () => ({ id: { $in: leaf('f1') } }),
    expected: ['c1', 'c3'],
    expectedUnwalled: ['c1', 'c2', 'c3'],
    note: 'c2 is a member of an other organization, c4 of an other object, and the empty record id is nobody',
    tenantId: 'org_a',
  },
  {
    name: 'a folder with no members lists nothing, never everything',
    where: () => ({ id: { $in: leaf('f_empty') } }),
    expected: [],
    note: 'an empty membership is $in: [], not no restriction',
    tenantId: 'org_a',
  },
  {
    name: 'another folder lists its own members',
    where: () => ({ id: { $in: leaf('f2') } }),
    expected: ['c5'],
    note: 'the folder reference is part of the match',
    tenantId: 'org_a',
  },
  {
    name: 'composes under $not: the complement of the members',
    where: () => ({ $not: { id: { $in: leaf('f1') } } }),
    expected: ['c2', 'c4', 'c5', 'c6'],
    expectedUnwalled: ['c4', 'c5', 'c6'],
    note: 'NOT IN over a subquery that holds no NULL',
    tenantId: 'org_a',
  },
  {
    name: 'composes with the request\'s own predicate under $and',
    where: () => ({ $and: [{ id: { $in: leaf('f1') } }, { name: 'Cyd' }] }),
    expected: ['c3'],
    note: 'the folder narrows the request, never widens it',
    tenantId: 'org_a',
  },
  {
    name: 'composes under $or',
    where: () => ({ $or: [{ id: { $in: leaf('f1') } }, { name: 'Fay' }] }),
    expected: ['c1', 'c3', 'c6'],
    expectedUnwalled: ['c1', 'c2', 'c3', 'c6'],
    note: 'the leaf is an ordinary $in branch',
    tenantId: 'org_a',
  },
]);

/** The refusal every misplaced leaf, and every leaf on a driver that does not evaluate it, is answered with. */
export const FOLDER_MEMBER_IDS_REFUSAL = Object.freeze({ code: 'INTERNAL_ERROR', status: 500 });

/** Misplaced spellings a driver refuses with {@link FOLDER_MEMBER_IDS_REFUSAL}. */
export const FOLDER_MEMBER_IDS_MISPLACED: ReadonlyArray<{ name: string; where: () => unknown }> = Object.freeze([
  { name: 'on a field other than id', where: () => ({ name: { $in: leaf('f1') } }) },
  { name: 'as a $nin comparand', where: () => ({ id: { $nin: leaf('f1') } }) },
  { name: 'as a bare equality value', where: () => ({ id: leaf('f1') }) },
  { name: 'as a list member', where: () => ({ id: { $in: [leaf('f1')] } }) },
]);
