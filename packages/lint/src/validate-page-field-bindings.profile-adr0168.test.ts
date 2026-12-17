// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D10 (AC-P4) — the lint half of the compact profile entry:
 * `display: 'profile'` only on a single-value reference or the title field,
 * `subtitleFields` only with it, and field names (no paths) that exist on the
 * profiled object. Generic fixture `fc_fixture_deal` → `fc_fixture_person`.
 */
import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings,
  PAGE_DETAILS_PROFILE_INVALID,
  PAGE_DETAILS_SUBTITLE_INVALID,
} from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = {
  objects: [
    {
      name: 'fc_fixture_deal',
      nameField: 'name',
      fields: {
        name: { type: 'text' },
        amount: { type: 'currency' },
        status: { type: 'text' },
        contact: { type: 'lookup', reference: 'fc_fixture_person' },
        watchers: { type: 'lookup', reference: 'fc_fixture_person', multiple: true },
      },
    },
    {
      name: 'fc_fixture_person',
      nameField: 'name',
      fields: {
        name: { type: 'text' },
        job_title: { type: 'text' },
        phone: { type: 'phone' },
        customer: { type: 'lookup', reference: 'fc_fixture_customer' },
      },
    },
    { name: 'fc_fixture_customer', fields: { name: { type: 'text' } } },
  ],
};
const details = (fields: unknown[]) => ({
  type: 'record:details',
  properties: { sections: [{ name: 's', label: 'S', fields }] },
});
const run = (fields: unknown[]) =>
  validatePageFieldBindings({
    ...stack,
    pages: [{ name: 'deal_page', object: 'fc_fixture_deal', regions: [{ name: 'main', components: [details(fields)] }] }],
  });
const only = (f: ReturnType<typeof run>, rule: string) => f.filter((x) => x.rule === rule);

describe('ADR-0168 D10 — profile entries (AC-P4)', () => {
  it('a profile on a single-value reference or on the title field raises nothing', () => {
    expect(run([
      { field: 'contact', display: 'profile', hideLabel: true, subtitleFields: ['job_title', 'phone'] },
      { field: 'name', display: 'profile', subtitleFields: ['status'] },
    ])).toEqual([]);
  });

  it('refuses display: profile on a field that is neither a reference nor the title field, by name', () => {
    const f = only(run([{ field: 'amount', display: 'profile' }]), PAGE_DETAILS_PROFILE_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].message).toContain('amount');
  });

  it('refuses display: profile on a multi-value reference', () => {
    const f = only(run([{ field: 'watchers', display: 'profile' }]), PAGE_DETAILS_PROFILE_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('watchers');
  });

  it('refuses display: profile on a path', () => {
    const f = only(run([{ field: 'contact.job_title', display: 'profile' }]), PAGE_DETAILS_PROFILE_INVALID);
    expect(f).toHaveLength(1);
  });

  it('refuses subtitleFields without display: profile', () => {
    const f = only(run([{ field: 'contact', subtitleFields: ['job_title'] }]), PAGE_DETAILS_SUBTITLE_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('display');
  });

  it('refuses a path inside subtitleFields', () => {
    const f = only(
      run([{ field: 'contact', display: 'profile', subtitleFields: ['customer.name'] }]),
      PAGE_DETAILS_SUBTITLE_INVALID,
    );
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('customer.name');
  });

  it('refuses a subtitle field the profiled object does not declare', () => {
    const f = only(
      run([{ field: 'contact', display: 'profile', subtitleFields: ['job_title', 'no_such_field'] }]),
      PAGE_DETAILS_SUBTITLE_INVALID,
    );
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('no_such_field');
    expect(f[0].message).toContain('fc_fixture_person');
  });

  it('judges own-profile subtitle fields against the bound object', () => {
    expect(only(run([{ field: 'name', display: 'profile', subtitleFields: ['job_title'] }]), PAGE_DETAILS_SUBTITLE_INVALID)).toHaveLength(1);
  });

  it('both rules are explained', () => {
    expect(explainRule(PAGE_DETAILS_PROFILE_INVALID)).toBeTruthy();
    expect(explainRule(PAGE_DETAILS_SUBTITLE_INVALID)).toBeTruthy();
  });
});
