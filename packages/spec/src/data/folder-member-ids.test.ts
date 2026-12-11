// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { FOLDER_MEMBER_IDS_BRAND, FolderMemberIds, isFolderMemberIds } from './folder-member-ids';
import { assertListComparandShapes } from './filter-comparand-shape';

const args = { object: 'contact', folder: 'f1', reader: 'u1' };

describe('[ADR-0159 D6] FolderMemberIds', () => {
  it('builds a frozen, branded leaf with the object, folder and reader as enumerable properties', () => {
    const l = FolderMemberIds.of(args);
    expect(isFolderMemberIds(l)).toBe(true);
    expect(Object.isFrozen(l)).toBe(true);
    expect({ ...l }).toEqual(args);
    expect(Object.keys(l)).toEqual(['object', 'folder', 'reader']);
    expect(Object.getOwnPropertyDescriptor(l, FOLDER_MEMBER_IDS_BRAND)).toMatchObject({ enumerable: false, writable: false, configurable: false, value: true });
  });

  it('refuses a blank argument, naming it', () => {
    for (const key of ['object', 'folder', 'reader'] as const) {
      expect(() => FolderMemberIds.of({ ...args, [key]: '' })).toThrow(new RegExp(`"${key}"`));
    }
  });

  it('loses the brand on every copy, so a copy is never recognised', () => {
    const l = FolderMemberIds.of(args);
    for (const copy of [JSON.parse(JSON.stringify(l)), structuredClone(l), { ...l }]) expect(isFolderMemberIds(copy)).toBe(false);
    expect(isFolderMemberIds(null)).toBe(false);
    expect(isFolderMemberIds([l])).toBe(false);
  });

  it('two readers\' leaves are never equal', () => {
    expect({ ...FolderMemberIds.of(args) }).not.toEqual({ ...FolderMemberIds.of({ ...args, reader: 'u2' }) });
  });

  describe('the comparand door', () => {
    const where = () => ({ id: { $in: FolderMemberIds.of(args) } });
    it('refuses the leaf as a non-list comparand unless the caller passes admitFolderMemberIds', () => {
      expect(() => assertListComparandShapes(where(), 'find')).toThrowError(/requires an ARRAY/);
      expect(() => assertListComparandShapes(where(), 'find', 'where', { admitReadableIds: true })).toThrowError(/requires an ARRAY/);
      expect(() => assertListComparandShapes(where(), 'find', 'where', { admitFolderMemberIds: true })).not.toThrow();
    });
    it('still refuses an unbranded copy when admitted: never dropped, never an empty list', () => {
      const copy = JSON.parse(JSON.stringify(where()));
      expect(() => assertListComparandShapes(copy, 'find', 'where', { admitFolderMemberIds: true })).toThrowError(/requires an ARRAY/);
    });
    it('admits it as $in only: $nin still refuses', () => {
      expect(() => assertListComparandShapes({ id: { $nin: FolderMemberIds.of(args) } }, 'find', 'where', { admitFolderMemberIds: true })).toThrowError();
    });
  });
});
