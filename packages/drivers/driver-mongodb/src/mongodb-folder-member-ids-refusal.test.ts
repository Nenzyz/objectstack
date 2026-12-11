// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0 review M2] `driver-mongodb` does not evaluate the
 * `FolderMemberIds` leaf: every spelling (the legal one included) is refused
 * with D3's envelope at `translateFilter`, before any I/O, never read as "no
 * restriction".
 */
import { describe, it, expect } from 'vitest';
import {
  FOLDER_MEMBER_IDS_CASES,
  FOLDER_MEMBER_IDS_MISPLACED,
  FOLDER_MEMBER_IDS_REFUSAL,
  lowerFilterCondition,
} from '@objectstack/spec/data';
import { translateFilter } from './mongodb-filter.js';

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });

describe('[ADR-0159 D6] driver-mongodb — FolderMemberIds refusal', () => {
  for (const c of FOLDER_MEMBER_IDS_CASES) {
    it(`${c.name} — refused`, () => {
      expect(() => translateFilter(seamed(c.where()))).toThrow();
      try { translateFilter(seamed(c.where())); } catch (err) { expect(err).toMatchObject(FOLDER_MEMBER_IDS_REFUSAL); }
    });
  }
  for (const m of FOLDER_MEMBER_IDS_MISPLACED) {
    it(`a leaf ${m.name} — refused`, () => {
      try { translateFilter(seamed(m.where())); expect.unreachable('not refused'); } catch (err) { expect(err).toMatchObject(FOLDER_MEMBER_IDS_REFUSAL); }
    });
  }
});
