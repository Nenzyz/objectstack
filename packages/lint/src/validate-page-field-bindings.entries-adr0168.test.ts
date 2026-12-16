// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D1, D1b, D9 — the lint half: `record:details` entry spans, one-hop
 * reference paths, and a card drawn inside a card. Generic fixture
 * `fc_fixture_deal` → `fc_fixture_customer`.
 */
import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings,
  PAGE_FIELD_PATH_INVALID,
  PAGE_DETAILS_ENTRY_SPAN_CONFLICT,
  PAGE_DETAILS_CARD_IN_CARD,
} from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = (extra: Record<string, unknown> = {}) => ({
  objects: [
    {
      name: 'fc_fixture_deal',
      fields: {
        name: { type: 'text' },
        amount: { type: 'currency' },
        customer: { type: 'lookup', reference: 'fc_fixture_customer' },
        tags: { type: 'lookup', reference: 'fc_fixture_customer', multiple: true },
        owner: { type: 'user' },
      },
    },
    {
      name: 'fc_fixture_customer',
      fields: { name: { type: 'text' }, web: { type: 'url' }, region: { type: 'lookup', reference: 'fc_fixture_region' } },
    },
    ...(extra.noCustomer ? [] : []),
  ],
});

const details = (fields: unknown[], props: Record<string, unknown> = {}) => ({
  type: 'record:details',
  properties: { sections: [{ name: 's', label: 'S', fields }], ...props },
});
const pageOf = (...components: unknown[]) => ({
  pages: [{ name: 'deal_page', object: 'fc_fixture_deal', regions: [{ name: 'main', components }] }],
});
const run = (components: unknown[], s: Record<string, unknown> = stack()) =>
  validatePageFieldBindings({ ...s, ...pageOf(...components) });
const only = (f: ReturnType<typeof run>, rule: string) => f.filter((x) => x.rule === rule);

describe('ADR-0168 D1b — reference paths, refused by name', () => {
  it('a well-formed path, bare or in an entry, raises nothing', () => {
    expect(run([details(['name', 'customer.web', { field: 'customer.name' }, { field: 'owner.name' }])])).toEqual([]);
  });

  it('two hops: refused, naming the path', () => {
    const f = only(run([details(['customer.web.x'])]), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].message).toContain('customer.web.x');
    expect(f[0].message).toMatch(/one hop/i);
  });

  it('a missing first segment: refused, naming it', () => {
    const f = only(run([details([{ field: 'missing.web' }])]), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"missing"');
    expect(f[0].path).toContain('fields[0].field');
  });

  it('a missing target field: refused, naming it', () => {
    const f = only(run([details(['customer.missing'])]), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"missing"');
    expect(f[0].message).toContain('fc_fixture_customer');
  });

  it('a first segment that is not a reference: refused', () => {
    const f = only(run([details(['amount.x'])]), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"amount"');
    expect(f[0].message).toMatch(/lookup|reference/);
  });

  it('a multi-value reference: refused', () => {
    expect(only(run([details(['tags.name'])]), PAGE_FIELD_PATH_INVALID)).toHaveLength(1);
  });

  it('a target object this stack does not declare is unknowable, not refused', () => {
    const s = { objects: [{ name: 'fc_fixture_deal', fields: { customer: { type: 'lookup', reference: 'elsewhere_customer' } } }] };
    expect(run([details(['customer.web'])], s)).toEqual([]);
  });
});

describe('ADR-0168 D1 — colSpan beside span', () => {
  it('is refused on the entry', () => {
    const f = only(run([details([{ field: 'amount', colSpan: 2, span: 'full' }])]), PAGE_DETAILS_ENTRY_SPAN_CONFLICT);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].path).toContain('fields[0]');
  });

  it('either alone is fine', () => {
    expect(run([details([{ field: 'amount', colSpan: 2 }, { field: 'name', span: 'full' }])])).toEqual([]);
  });
});

describe('ADR-0168 D9 — a card drawn inside a card', () => {
  const card = (children: unknown[]) => ({ type: 'page:card', properties: { title: 'T', children } });

  it('warns for a page:card whose only child is a card-face record:details, naming the fix', () => {
    const f = only(run([card([details(['name'])])]), PAGE_DETAILS_CARD_IN_CARD);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].hint).toMatch(/page:card/);
  });

  it('warns when presentation is the explicit card', () => {
    expect(only(run([card([details(['name'], { presentation: 'card' })])]), PAGE_DETAILS_CARD_IN_CARD)).toHaveLength(1);
  });

  it('does not warn for a flat details, or a page:card holding two blocks', () => {
    expect(only(run([card([details(['name'], { presentation: 'flat' })])]), PAGE_DETAILS_CARD_IN_CARD)).toEqual([]);
    expect(only(run([card([details(['name']), details(['amount'])])]), PAGE_DETAILS_CARD_IN_CARD)).toEqual([]);
  });

  it('does not warn for a record:details outside a page:card', () => {
    expect(only(run([details(['name'])]), PAGE_DETAILS_CARD_IN_CARD)).toEqual([]);
  });
});

describe('explanations', () => {
  it('every new id has one', () => {
    for (const id of [PAGE_FIELD_PATH_INVALID, PAGE_DETAILS_ENTRY_SPAN_CONFLICT, PAGE_DETAILS_CARD_IN_CARD]) {
      expect(explainRule(id)).toBeTruthy();
    }
  });
});
