import { describe, it, expect } from 'vitest';
import { resolveSectionFace } from '../sectionFace';

const base = { defaultRecordPage: false, printPage: false };

describe('resolveSectionFace', () => {
  it('authored page, no key → card (unchanged)', () => {
    expect(resolveSectionFace({ ...base, title: 'A' })).toBe('card');
  });
  it('default record page, no key → flat (unchanged)', () => {
    expect(resolveSectionFace({ ...base, defaultRecordPage: true, title: 'A' })).toBe('flat');
  });
  it('presentation flat on an authored page → flat; card on the default page → card', () => {
    expect(resolveSectionFace({ ...base, presentation: 'flat', title: 'A' })).toBe('flat');
    expect(resolveSectionFace({ ...base, defaultRecordPage: true, presentation: 'card', title: 'A' })).toBe('card');
  });
  it('print never takes flat', () => {
    expect(resolveSectionFace({ ...base, printPage: true, defaultRecordPage: true })).toBe('card');
    expect(resolveSectionFace({ ...base, printPage: true, presentation: 'flat' })).toBe('card');
  });
  it('showBorder true draws a card under flat', () => {
    expect(resolveSectionFace({ ...base, presentation: 'flat', showBorder: true })).toBe('card');
  });
  it('untitled, non-collapsible, showBorder false is bare under card, flat stays flat', () => {
    expect(resolveSectionFace({ ...base, showBorder: false })).toBe('bare');
    expect(resolveSectionFace({ ...base, showBorder: false, title: 'A' })).toBe('card');
    expect(resolveSectionFace({ ...base, showBorder: false, collapsible: true })).toBe('card');
    expect(resolveSectionFace({ ...base, presentation: 'flat', showBorder: false })).toBe('flat');
  });
});
