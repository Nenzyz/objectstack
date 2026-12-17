// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `profile-rail` page template and the `record:details` presentation knobs
 * (`presentation`, `labelLayout`, `emptyFields`). Purely additive: absent keys
 * stay absent after a parse (the renderer owns the defaults).
 */
import { describe, expect, it } from 'vitest';
import { RecordDetailsProps } from './component.zod';
import { PAGE_TEMPLATE_SLOTS, PageSchema, PageTemplateSchema } from './page.zod';

const region = (name: string) => ({ name, components: [{ type: 'record:details' }] });
const page = (regions: unknown[], template = 'profile-rail') => ({
  name: 'account_profile', label: 'Account profile', type: 'record', object: 'account', template, regions,
});

describe('profile-rail template', () => {
  it('is registered with header / sidebar / main / aside (ADR-0168 D6)', () => {
    expect(PAGE_TEMPLATE_SLOTS['profile-rail']).toEqual(['header', 'sidebar', 'main', 'aside']);
    expect(PageTemplateSchema.safeParse('profile-rail').success).toBe(true);
  });

  it('parses a record page with a sidebar rail and a main workspace', () => {
    expect(PageSchema.safeParse(page([region('sidebar'), region('main')])).success).toBe(true);
  });

  it.each(['footer'])('refuses a %s region, at the region name', (name) => {
    const r = PageSchema.safeParse(page([region('main'), region(name)]));
    expect(r.success).toBe(false);
    if (!r.success) {
      const issue = r.error.issues.find((i) => i.path.join('.') === 'regions.1.name');
      expect(issue).toBeDefined();
      expect(issue!.message).toMatch(/header/);
    }
  });

  it('refuses a second sidebar', () => {
    expect(PageSchema.safeParse(page([region('sidebar'), region('sidebar'), region('main')])).success).toBe(false);
  });
});

describe('record:details presentation knobs', () => {
  it.each([
    ['presentation', ['flat', 'card'], 'boxed'],
    ['labelLayout', ['stacked', 'inline'], 'horizontal'],
    ['emptyFields', ['per-section', 'header-toggle', 'edit-only', 'show'], 'always'],
  ] as const)('%s accepts its members and refuses an unknown one', (key, members, bad) => {
    for (const m of members) expect(RecordDetailsProps.safeParse({ [key]: m }).success).toBe(true);
    expect(RecordDetailsProps.safeParse({ [key]: bad }).success).toBe(false);
  });

  it('does not leak defaults for absent keys', () => {
    const parsed = RecordDetailsProps.parse({ inlineEdit: true });
    for (const k of ['presentation', 'labelLayout', 'emptyFields']) expect(Object.keys(parsed)).not.toContain(k);
  });

  it('keeps `columns` a string enum', () => {
    expect(RecordDetailsProps.safeParse({ columns: 2 }).success).toBe(false);
    expect(RecordDetailsProps.safeParse({ columns: '3' }).success).toBe(true);
  });
});
