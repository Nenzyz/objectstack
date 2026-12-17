// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D6 (AC-A2) — `asideDefaultOpen` is meaningful only on a
 * `profile-rail` page that places an `aside`; the lint refuses it elsewhere.
 */
import { describe, it, expect } from 'vitest';
import { validatePageFieldBindings, PAGE_ASIDE_DEFAULT_OPEN_WITHOUT_ASIDE } from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = { objects: [{ name: 'fc_fixture_deal', fields: { name: { type: 'text' } } }] };
const reg = (name: string) => ({ name, components: [{ type: 'record:details' }] });
const run = (page: Record<string, unknown>) =>
  validatePageFieldBindings({ ...stack, pages: [{ name: 'deal_page', object: 'fc_fixture_deal', type: 'record', ...page }] })
    .filter((f) => f.rule === PAGE_ASIDE_DEFAULT_OPEN_WITHOUT_ASIDE);

describe('ADR-0168 D6 — asideDefaultOpen lint (AC-A2)', () => {
  it('raises nothing on a profile-rail page with an aside', () => {
    expect(run({ template: 'profile-rail', asideDefaultOpen: true, regions: [reg('main'), reg('aside')] })).toEqual([]);
  });
  it('raises nothing when asideDefaultOpen is absent or false', () => {
    expect(run({ template: 'profile-rail', regions: [reg('main')] })).toEqual([]);
    expect(run({ template: 'profile-rail', asideDefaultOpen: false, regions: [reg('main')] })).toEqual([]);
  });
  it('refuses asideDefaultOpen: true on a profile-rail page without an aside', () => {
    const f = run({ template: 'profile-rail', asideDefaultOpen: true, regions: [reg('main')] });
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].path).toBe('asideDefaultOpen');
    expect(f[0].message).toContain('aside');
  });
  it('refuses it on another template, even one that places an aside', () => {
    const f = run({ template: 'default', asideDefaultOpen: true, regions: [reg('main'), reg('aside')] });
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('profile-rail');
  });
  it('is explained', () => {
    expect(explainRule(PAGE_ASIDE_DEFAULT_OPEN_WITHOUT_ASIDE)).toBeTruthy();
  });
});
