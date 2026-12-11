// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0] `driver-memory` evaluates the `FolderMemberIds` leaf in
 * process: it reads the folder's member ids from its own member table and
 * hashes them once. It owes no tenant wall (it refuses a tenant-scoped call),
 * so the case-set runs without a tenant option. A misplaced leaf is refused
 * with ADR-0139 D3's envelope.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
  FOLDER_MEMBER_CONTACT_OBJECT,
  FOLDER_MEMBER_CONTACT_ROWS,
  FOLDER_MEMBER_IDS_CASES,
  FOLDER_MEMBER_IDS_MISPLACED,
  FOLDER_MEMBER_IDS_REFUSAL,
  FOLDER_MEMBER_ROWS,
  FOLDER_MEMBER_TABLE,
  FolderMemberIds,
  lowerFilterCondition,
} from '@objectstack/spec/data';
import { InMemoryDriver } from './memory-driver.js';

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
const TEXT = (name: string) => ({ type: 'text', name });
const sortedIds = (rows: Array<Record<string, unknown>>): string[] => rows.map((r) => String(r.id)).sort();

describe('[ADR-0159 D6] InMemoryDriver — FolderMemberIds conformance', () => {
  let driver: InMemoryDriver;

  beforeAll(async () => {
    driver = new InMemoryDriver({ persistence: false });
    await driver.connect();
    await driver.syncSchema(FOLDER_MEMBER_CONTACT_OBJECT, { fields: { id: TEXT('id'), name: TEXT('name'), organization_id: TEXT('organization_id') } });
    await driver.syncSchema(FOLDER_MEMBER_TABLE, {
      fields: { id: TEXT('id'), folder: TEXT('folder'), object_name: TEXT('object_name'), record_id: TEXT('record_id'), organization_id: TEXT('organization_id') },
    });
    for (const row of FOLDER_MEMBER_CONTACT_ROWS) await driver.create(FOLDER_MEMBER_CONTACT_OBJECT, { ...row });
    for (const row of FOLDER_MEMBER_ROWS) await driver.create(FOLDER_MEMBER_TABLE, { ...row });
  });

  describe('shared conformance cases', () => {
    for (const c of FOLDER_MEMBER_IDS_CASES) {
      // The memory driver refuses a tenant-scoped call, so the case runs
      // without one and answers `expectedUnwalled` where the wall matters; the
      // tenant-wall expectation is the SQL drivers' (their conformance test).
      it(c.name, async () => {
        const rows = await driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed(c.where()) });
        const want = [...(c.expectedUnwalled ?? c.expected)];
        expect(sortedIds(rows), c.note).toEqual(want);
        expect(await driver.count(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed(c.where()) }), c.note).toBe(want.length);
      });
    }
  });

  describe('refusals', () => {
    for (const m of FOLDER_MEMBER_IDS_MISPLACED) {
      it(`a leaf ${m.name} is refused with the composition-fault envelope`, async () => {
        await expect(driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: seamed(m.where()) })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
      });
    }

    it('an unbranded copy never evaluates: it is not a list, and is refused rather than read as everything', async () => {
      const copy = JSON.parse(JSON.stringify(FolderMemberIds.of({ object: FOLDER_MEMBER_CONTACT_OBJECT, folder: 'f1', reader: 'u' })));
      await expect(driver.find(FOLDER_MEMBER_CONTACT_OBJECT, { where: { id: { $in: copy } } })).rejects.toBeDefined();
    });
  });
});
