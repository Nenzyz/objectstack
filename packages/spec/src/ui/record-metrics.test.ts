// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0168 D5 — `record:metrics`: a row of 1-6 figure tiles about this record.

import { describe, expect, it } from 'vitest';
import { ComponentPropsMap, RecordMetricsProps } from './component.zod';
import { PageComponentType } from './page.zod';

const FIELD_TILE = { label: 'Amount', value: { field: 'amount' } };

describe('ADR-0168 D5: record:metrics props', () => {
  it('is a page component type and has a per-type door', () => {
    expect(PageComponentType.safeParse('record:metrics').success).toBe(true);
    expect(ComponentPropsMap['record:metrics']).toBeDefined();
  });

  it('accepts the three value arms', () => {
    const r = RecordMetricsProps.safeParse({
      tiles: [
        FIELD_TILE,
        { label: 'Emails out', value: { aggregate: 'count', object: 'touch', relationshipField: 'deal', filter: [{ field: 'kind', operator: 'equals', value: 'email' }] } },
        { label: 'Total', value: { aggregate: 'sum', object: 'deal', field: 'amount', relationshipField: 'customer', relationshipValueField: 'id' } },
        { label: 'Idle', value: { daysSince: { field: 'created_at' } }, format: 'days' },
        { label: 'Last stage', value: { daysSince: { aggregate: 'max', object: 'stage_log', field: 'started_at', relationshipField: 'deal' } } },
      ],
    });
    expect(r.success).toBe(true);
  });

  it('accepts every format, colour, icon and description', () => {
    for (const format of ['number', 'currency', 'percent', 'date', 'days']) {
      expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, format }] }).success).toBe(true);
    }
    for (const color of ['neutral', 'info', 'success', 'warning', 'danger']) {
      expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, color }] }).success).toBe(true);
    }
    expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, icon: 'mail', description: 'd' }] }).success).toBe(true);
  });

  it('refuses 0 tiles and more than 6', () => {
    expect(RecordMetricsProps.safeParse({ tiles: [] }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: Array.from({ length: 7 }, () => FIELD_TILE) }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: Array.from({ length: 6 }, () => FIELD_TILE) }).success).toBe(true);
  });

  it('refuses an unknown format, colour, tile key and value key', () => {
    expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, format: 'bytes' }] }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, color: 'pink' }] }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: [{ ...FIELD_TILE, bogus: 1 }] }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: [{ label: 'x', value: { field: 'a', object: 'b' } }] }).success).toBe(false);
  });

  it('refuses sum/avg/min/max without field, and an aggregate without relationshipField or object', () => {
    const agg = (extra: object) => RecordMetricsProps.safeParse({ tiles: [{ label: 'x', value: { object: 'o', relationshipField: 'r', ...extra } }] }).success;
    expect(agg({ aggregate: 'count' })).toBe(true);
    expect(agg({ aggregate: 'sum' })).toBe(false);
    expect(agg({ aggregate: 'sum', field: 'amount' })).toBe(true);
    expect(RecordMetricsProps.safeParse({ tiles: [{ label: 'x', value: { aggregate: 'count', object: 'o' } }] }).success).toBe(false);
    expect(RecordMetricsProps.safeParse({ tiles: [{ label: 'x', value: { aggregate: 'count', relationshipField: 'r' } }] }).success).toBe(false);
  });

  it('refuses a daysSince aggregate without field and a daysSince with count', () => {
    const ds = (daysSince: object) => RecordMetricsProps.safeParse({ tiles: [{ label: 'x', value: { daysSince } }] }).success;
    expect(ds({ field: 'created_at' })).toBe(true);
    expect(ds({ aggregate: 'max', object: 'o', relationshipField: 'r' })).toBe(false);
    expect(ds({ aggregate: 'min', object: 'o', field: 'f', relationshipField: 'r' })).toBe(true);
  });
});
