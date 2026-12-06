import { describe, it, expect } from 'vitest';
import { sectionEmptyFold } from '../emptiness';

const fields = ['a', 'b', 'c', 'd'].map((name) => ({ name }));
const ctx = { isEditing: false, isPrintPage: false, isMobile: false };

describe('sectionEmptyFold', () => {
  it('per-section: density heuristic hides when >=25% empty with something filled', () => {
    const r = sectionEmptyFold({ fields }, { a: 1, b: 2, c: 3 }, ctx);
    expect(r).toMatchObject({ emptyCount: 1, shouldAutoHide: true, hideSection: false, foldSection: false, alwaysHide: false });
  });
  it('print and edit mode turn the heuristic off', () => {
    expect(sectionEmptyFold({ fields }, { a: 1 }, { ...ctx, isPrintPage: true }).shouldAutoHide).toBe(false);
    expect(sectionEmptyFold({ fields }, { a: 1 }, { ...ctx, isEditing: true }).shouldAutoHide).toBe(false);
  });
  it('all-empty: hideEmpty hides, otherwise folds', () => {
    expect(sectionEmptyFold({ fields, hideEmpty: true }, {}, ctx).hideSection).toBe(true);
    expect(sectionEmptyFold({ fields }, {}, ctx)).toMatchObject({ hideSection: false, foldSection: true });
  });
  it('edit-only: always hides in read mode (print too), never in edit mode', () => {
    expect(sectionEmptyFold({ fields }, { a: 1 }, { ...ctx, isPrintPage: true, mode: 'edit-only' }).alwaysHide).toBe(true);
    expect(sectionEmptyFold({ fields }, {}, { ...ctx, mode: 'edit-only' })).toMatchObject({ hideSection: true, foldSection: false });
    expect(sectionEmptyFold({ fields }, {}, { ...ctx, isEditing: true, mode: 'edit-only' })).toMatchObject({ alwaysHide: false, hideSection: false });
  });
});
