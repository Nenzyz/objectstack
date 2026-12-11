// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0 review M2] The engine's in-memory evaluation of a plugin
 * driver's rows has no semi-join to read a `FolderMemberIds` leaf with: every
 * spelling is refused with D3's envelope.
 */
import { describe, it, expect } from 'vitest';
import { FOLDER_MEMBER_IDS_CASES, FOLDER_MEMBER_IDS_MISPLACED, FOLDER_MEMBER_IDS_REFUSAL } from '@objectstack/spec/data';
import { assertDriverWhereEvaluableInMemory } from './driver-query-in-memory.js';

describe('[ADR-0159 D6] driver-query-in-memory — FolderMemberIds refusal', () => {
  const refusalOf = (where: unknown): unknown => { try { assertDriverWhereEvaluableInMemory(where); return null; } catch (e) { return e; } };
  for (const c of FOLDER_MEMBER_IDS_CASES) {
    it(`${c.name} — refused`, () => { expect(refusalOf(c.where())).toMatchObject(FOLDER_MEMBER_IDS_REFUSAL); });
  }
  for (const m of FOLDER_MEMBER_IDS_MISPLACED) {
    it(`a leaf ${m.name} — refused`, () => { expect(refusalOf(m.where())).toMatchObject(FOLDER_MEMBER_IDS_REFUSAL); });
  }
});
