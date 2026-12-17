// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D5 (AC-M6) — the lint half of `record:metrics`: record pages only,
 * every object and field must exist, `relationshipField` must reference the
 * page object (or, with `relationshipValueField`, the parent field's target),
 * `sum`/`avg`/`min`/`max` need a `field`, and at most 6 tiles.
 * Generic fixture `fc_fixture_deal` / `fc_fixture_touch` / `fc_fixture_customer`.
 */
import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings,
  PAGE_METRICS_NOT_RECORD_PAGE,
  PAGE_METRICS_OBJECT_UNKNOWN,
  PAGE_METRICS_FIELD_UNKNOWN,
  PAGE_METRICS_RELATIONSHIP_INVALID,
  PAGE_METRICS_AGGREGATE_FIELD_REQUIRED,
  PAGE_METRICS_TOO_MANY_TILES,
} from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = {
  objects: [
    {
      name: 'fc_fixture_deal',
      fields: {
        name: { type: 'text' },
        amount: { type: 'currency' },
        created_at: { type: 'datetime' },
        code: { type: 'text' },
        customer: { type: 'lookup', reference: 'fc_fixture_customer' },
      },
    },
    {
      name: 'fc_fixture_customer',
      fields: { name: { type: 'text' }, industry: { type: 'text' } },
    },
    {
      name: 'fc_fixture_touch',
      fields: {
        deal: { type: 'lookup', reference: 'fc_fixture_deal' },
        customer: { type: 'lookup', reference: 'fc_fixture_customer' },
        by_code: { type: 'text' },
        kind: { type: 'text' },
        weight: { type: 'number' },
        at: { type: 'datetime' },
      },
    },
  ],
};

const metrics = (tiles: unknown[]) => ({ type: 'record:metrics', properties: { tiles } });
const tileAgg = (value: Record<string, unknown>) => ({ label: 'T', value });
const run = (component: unknown, pageProps: Record<string, unknown> = { type: 'record' }) =>
  validatePageFieldBindings({
    ...stack,
    pages: [{ name: 'deal_page', object: 'fc_fixture_deal', ...pageProps, regions: [{ name: 'main', components: [component] }] }],
  });
const only = (f: ReturnType<typeof run>, rule: string) => f.filter((x) => x.rule === rule);

describe('ADR-0168 D5 — record:metrics lint (AC-M6)', () => {
  it('a well-formed block raises nothing', () => {
    expect(run(metrics([
      { label: 'Amount', value: { field: 'amount' } },
      { label: 'Cust', value: { field: 'customer.industry' } },
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal', filter: [{ field: 'kind', operator: 'equals', value: 'email' }] }),
      tileAgg({ aggregate: 'sum', object: 'fc_fixture_touch', field: 'weight', relationshipField: 'deal' }),
      tileAgg({ daysSince: { aggregate: 'max', object: 'fc_fixture_touch', field: 'at', relationshipField: 'deal' } }),
      tileAgg({ daysSince: { field: 'created_at' } }),
    ]))).toEqual([]);
  });

  it('refused on a non-record page', () => {
    const f = only(run(metrics([{ label: 'A', value: { field: 'amount' } }]), { type: 'app' }), PAGE_METRICS_NOT_RECORD_PAGE);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].message).toContain('record:metrics');
  });

  it('refuses an unknown aggregate object, naming it', () => {
    const f = only(run(metrics([tileAgg({ aggregate: 'count', object: 'fc_fixture_nope', relationshipField: 'deal' })])), PAGE_METRICS_OBJECT_UNKNOWN);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('fc_fixture_nope');
  });

  it('accepts an aggregate over an object a dependency package of the artifact provides (FC-FORK-FIX3)', () => {
    const withDep = (component: unknown) =>
      validatePageFieldBindings({
        ...stack,
        packages: [
          { manifest: { objects: [{ name: 'fc_fixture_dep_touch', fields: { deal: { type: 'lookup', reference: 'fc_fixture_deal' } } }] } },
        ],
        pages: [{ name: 'deal_page', object: 'fc_fixture_deal', type: 'record', regions: [{ name: 'main', components: [component] }] }],
      });
    const tile = metrics([tileAgg({ aggregate: 'count', object: 'fc_fixture_dep_touch', relationshipField: 'deal' })]);
    expect(only(withDep(tile), PAGE_METRICS_OBJECT_UNKNOWN)).toEqual([]);
    // still refused when no package of the artifact provides it
    const nope = metrics([tileAgg({ aggregate: 'count', object: 'fc_fixture_nope', relationshipField: 'deal' })]);
    expect(only(withDep(nope), PAGE_METRICS_OBJECT_UNKNOWN)).toHaveLength(1);
  });

  it('refuses an unknown field: the record\'s own, the aggregated one, a filter field and a daysSince field', () => {
    const f = only(run(metrics([
      { label: 'A', value: { field: 'nope_a' } },
      tileAgg({ aggregate: 'sum', object: 'fc_fixture_touch', field: 'nope_b', relationshipField: 'deal' }),
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal', filter: [{ field: 'nope_c', operator: 'equals', value: 1 }] }),
      tileAgg({ daysSince: { field: 'nope_d' } }),
    ])), PAGE_METRICS_FIELD_UNKNOWN);
    expect(f.map((x) => x.message.match(/nope_[a-d]/)?.[0])).toEqual(['nope_a', 'nope_b', 'nope_c', 'nope_d']);
  });

  it('refuses a relationshipField that does not reference the page object', () => {
    const f = only(run(metrics([
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'customer' }), // references customer, not deal
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'kind' }), // not a reference
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'nope' }), // no such field
    ])), PAGE_METRICS_RELATIONSHIP_INVALID);
    expect(f).toHaveLength(3);
    expect(f[0].message).toContain('fc_fixture_deal');
  });

  it('with relationshipValueField, the relationshipField must reference the PARENT field\'s target', () => {
    // the deal's `customer` references customer; touch.customer references customer → fine
    expect(only(run(metrics([
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'customer', relationshipValueField: 'customer' }),
    ])), PAGE_METRICS_RELATIONSHIP_INVALID)).toEqual([]);
    // touch.deal references deal, not customer → refused
    expect(only(run(metrics([
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal', relationshipValueField: 'customer' }),
    ])), PAGE_METRICS_RELATIONSHIP_INVALID)).toHaveLength(1);
    // a parent field that is not a reference (a code the child stores): not judged by target
    expect(only(run(metrics([
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'by_code', relationshipValueField: 'code' }),
    ])), PAGE_METRICS_RELATIONSHIP_INVALID)).toEqual([]);
    // the parent field must exist on the page object
    expect(only(run(metrics([
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal', relationshipValueField: 'nope_p' }),
    ])), PAGE_METRICS_FIELD_UNKNOWN)).toHaveLength(1);
  });

  it('refuses sum/avg/min/max without a field (count needs none), also in daysSince', () => {
    const f = only(run(metrics([
      tileAgg({ aggregate: 'sum', object: 'fc_fixture_touch', relationshipField: 'deal' }),
      tileAgg({ aggregate: 'count', object: 'fc_fixture_touch', relationshipField: 'deal' }),
      tileAgg({ daysSince: { aggregate: 'min', object: 'fc_fixture_touch', relationshipField: 'deal' } }),
    ])), PAGE_METRICS_AGGREGATE_FIELD_REQUIRED);
    expect(f).toHaveLength(2);
  });

  it('refuses more than 6 tiles, accepts exactly 6', () => {
    const tile = { label: 'A', value: { field: 'amount' } };
    expect(only(run(metrics(Array.from({ length: 7 }, () => tile))), PAGE_METRICS_TOO_MANY_TILES)).toHaveLength(1);
    expect(only(run(metrics(Array.from({ length: 6 }, () => tile))), PAGE_METRICS_TOO_MANY_TILES)).toEqual([]);
  });

  it('every new id has an explanation', () => {
    for (const id of [
      PAGE_METRICS_NOT_RECORD_PAGE, PAGE_METRICS_OBJECT_UNKNOWN, PAGE_METRICS_FIELD_UNKNOWN,
      PAGE_METRICS_RELATIONSHIP_INVALID, PAGE_METRICS_AGGREGATE_FIELD_REQUIRED, PAGE_METRICS_TOO_MANY_TILES,
    ]) {
      expect(explainRule(id)).toBeTruthy();
    }
  });
});
