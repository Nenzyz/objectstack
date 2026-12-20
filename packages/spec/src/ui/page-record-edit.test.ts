// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `PageSchema.recordEdit` (ADR-0170 D1, AC-E1) — a record page chooses its edit
 * mode: `'session'` (today's) or `'open'` (inputs at rest). The key parses on a
 * record page bound to an object and is refused, naming the key, anywhere else.
 */
import { describe, expect, it } from 'vitest';
import { PageSchema } from './page.zod';
import { misplacedDefaultPageRefusal } from './default-record-page';

const record = (extra: Record<string, unknown> = {}) => ({
  name: 'deal_record',
  label: 'Deal',
  type: 'record' as const,
  object: 'deal',
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
  ...extra,
});

const issuesOf = (value: unknown) => {
  const r = PageSchema.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
};

describe('PageSchema.recordEdit (ADR-0170 D1)', () => {
  it('control: a record page without the key parses and carries no default', () => {
    const r = PageSchema.safeParse(record());
    expect(r.success).toBe(true);
    if (r.success) expect('recordEdit' in r.data).toBe(false);
  });

  it.each(['session', 'open'])('a record page bound to an object may declare %s', (mode) => {
    const r = PageSchema.safeParse(record({ recordEdit: mode }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.recordEdit).toBe(mode);
  });

  it('is valid on a slotted record page too', () => {
    expect(issuesOf(record({ kind: 'slotted', regions: undefined, slots: {}, recordEdit: 'open' }))).toEqual([]);
  });

  it('refuses a value outside the two modes', () => {
    expect(issuesOf(record({ recordEdit: 'always' })).length).toBeGreaterThan(0);
    expect(issuesOf(record({ recordEdit: true })).length).toBeGreaterThan(0);
  });

  it('is refused, naming the key, on a record page that binds no object', () => {
    const { object: _o, ...unbound } = record();
    expect(issuesOf(unbound)).toEqual([]);
    const issues = issuesOf({ ...unbound, recordEdit: 'open' });
    expect(issues.map((i) => i.path)).toContain('recordEdit');
    expect(issues.find((i) => i.path === 'recordEdit')!.message).toContain('recordEdit');
  });

  it.each(['home', 'list', 'app', 'utility'])('is refused on a %s page', (type) => {
    const page = { name: 'p', label: 'P', type, regions: [] };
    expect(issuesOf(page).map((i) => i.path)).not.toContain('recordEdit');
    const issues = issuesOf({ ...page, recordEdit: 'open' });
    expect(issues.map((i) => i.path)).toContain('recordEdit');
  });

  it('the registry door prints the parse sentence', () => {
    const page = { name: 'landing', label: 'L', type: 'home', regions: [], recordEdit: 'open' };
    const refusal = misplacedDefaultPageRefusal(page);
    expect(refusal).toContain('recordEdit');
    expect(issuesOf(page).find((i) => i.path === 'recordEdit')!.message).toBe(refusal);
    expect(misplacedDefaultPageRefusal(record({ recordEdit: 'open' }))).toBeUndefined();
  });

  it('judges recordEdit on its own beside the other placement keys', () => {
    const page = { name: 'landing', label: 'L', type: 'home', regions: [], isDefault: true, recordEdit: 'open' };
    expect(issuesOf(page).map((i) => i.path).sort()).toEqual(['isDefault', 'recordEdit']);
  });
});
