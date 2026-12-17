// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D10: a `record:details` entry may draw a compact record profile
 * (`display: 'profile'`, up to three `subtitleFields`). Entries without the new
 * keys stay byte for byte.
 */
import { describe, expect, it } from 'vitest';
import { RecordDetailsProps } from './component.zod';

const parse = (fields: unknown[]) =>
  RecordDetailsProps.safeParse({ sections: [{ name: 's', label: 'S', fields }] });

describe('ADR-0168 D10: profile entries', () => {
  it('accepts display: profile with up to three subtitleFields', () => {
    const r = parse([{ field: 'contact', display: 'profile', hideLabel: true, subtitleFields: ['job_title', 'phone', 'email'] }]);
    expect(r.success).toBe(true);
  });

  it('accepts a profile entry with no subtitleFields', () => {
    expect(parse([{ field: 'name', display: 'profile' }]).success).toBe(true);
  });

  it('refuses a display other than "profile"', () => {
    expect(parse([{ field: 'contact', display: 'card' }]).success).toBe(false);
  });

  it('refuses more than three subtitleFields and empty names', () => {
    expect(parse([{ field: 'c', display: 'profile', subtitleFields: ['a', 'b', 'c', 'd'] }]).success).toBe(false);
    expect(parse([{ field: 'c', display: 'profile', subtitleFields: [''] }]).success).toBe(false);
  });

  it('leaves an entry without the new keys unchanged', () => {
    const r = RecordDetailsProps.parse({ sections: [{ name: 's', label: 'S', fields: [{ field: 'amount', hideLabel: true }] }] });
    expect(r.sections?.[0].fields).toEqual([{ field: 'amount', hideLabel: true }]);
  });
});
