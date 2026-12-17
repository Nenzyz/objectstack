/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D5 (AC-M1 .. AC-M5) — `record:metrics`: a row of figure tiles about
 * this record. Generic fixture app only (`../../__tests__/fixtures/fcFixtureApp`).
 * The data door here is an in-memory fake that EVALUATES the filter it is sent,
 * so a wrong tie (relationship field, value field, authored filter) changes the
 * number a tile draws.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecordContextProvider } from '@object-ui/react';
import { RecordMetricsRenderer } from '../record-metrics';
import { FC_DEAL, asAlice, asBob, fcDealRecord, fcDealSchema } from '../../__tests__/fixtures/fcFixtureApp';

const TOUCH = 'fc_fixture_touch';
const STAGE_LOG = 'fc_fixture_deal_stage_log';

const TOUCHES = [
  { id: 't1', deal: 'D1', kind: 'email', direction: 'out' },
  { id: 't2', deal: 'D1', kind: 'email', direction: 'out' },
  { id: 't3', deal: 'D1', kind: 'email', direction: 'in' },
  { id: 't4', deal: 'D1', kind: 'call', direction: 'out' },
  { id: 't5', deal: 'D2', kind: 'email', direction: 'out' },
];
const DEALS = [
  { id: 'D1', customer: 'C1', amount: 10 },
  { id: 'D2', customer: 'C1', amount: 20 },
  { id: 'D3', customer: 'C2', amount: 40 },
];
const LOGS = [
  { id: 'l1', deal: 'D1', started_at: '2026-12-01T09:00:00Z' },
  { id: 'l2', deal: 'D1', started_at: '2026-12-10T09:00:00Z' },
];

/** In-memory data door: `rows` per object, an organization tag per row. */
function door(rows: Record<string, Array<Record<string, unknown>>>) {
  const matches = (row: Record<string, unknown>, node: unknown): boolean => {
    if (!node) return true;
    const list = node as unknown[];
    return list.every((rule) => {
      const [field, op, value] = rule as [string, string, unknown];
      if (op === 'equals' || op === '=') return row[field] === value;
      throw new Error(`fake door: operator ${op}`);
    });
  };
  const aggregate = vi.fn(async (object: string, q: { field?: string; function: string; filter?: unknown }) => {
    const hit = (rows[object] ?? []).filter((r) => matches(r, q.filter));
    if (q.function === 'count') return [{ count: hit.length }];
    const vals = hit.map((r) => r[q.field as string]).filter((v) => v != null) as Array<number | string>;
    if (!vals.length) return [{ [`${q.field}_${q.function}`]: null }];
    const sorted = [...vals].sort();
    const v =
      q.function === 'sum' ? (vals as number[]).reduce((a, b) => a + b, 0)
      : q.function === 'min' ? sorted[0]
      : q.function === 'max' ? sorted[sorted.length - 1]
      : (vals as number[]).reduce((a, b) => a + b, 0) / vals.length;
    return [{ [`${q.field}_${q.function}`]: v }];
  });
  return { aggregate, find: vi.fn(), getObjectSchema: vi.fn(async () => fcDealSchema) };
}

function mount(
  tiles: unknown[],
  opts: { dataSource?: ReturnType<typeof door>; record?: Record<string, unknown>; reader?: typeof asAlice } = {},
) {
  const dataSource = opts.dataSource ?? door({ [TOUCH]: TOUCHES, [FC_DEAL]: DEALS, [STAGE_LOG]: LOGS });
  const record = opts.record ?? fcDealRecord;
  const reader = opts.reader ?? asAlice;
  const view = render(
    reader(
      <RecordContextProvider
        objectName={FC_DEAL}
        recordId={record.id as string}
        data={record}
        objectSchema={fcDealSchema as never}
        dataSource={dataSource as never}
      >
        <RecordMetricsRenderer schema={{ type: 'record:metrics', tiles } as never} />
      </RecordContextProvider>,
    ),
  );
  return { dataSource, ...view };
}

const tile = (label: string) => screen.getByText(label).closest('[data-testid="record-metrics-tile"]') as HTMLElement;
const valueOf = (label: string) => within(tile(label)).getByTestId('record-metrics-value').textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const emailsOut = {
  label: 'Emails out',
  value: {
    aggregate: 'count', object: TOUCH, relationshipField: 'deal',
    filter: [
      { field: 'kind', operator: 'equals', value: 'email' },
      { field: 'direction', operator: 'equals', value: 'out' },
    ],
  },
};

describe('ADR-0168 D5 — record:metrics', () => {
  it('AC-M1: a count tile with a filter draws THIS deal\'s count, another deal its own', async () => {
    const first = mount([emailsOut]);
    await waitFor(() => expect(valueOf('Emails out')).toBe('2'));
    first.unmount();
    mount([emailsOut], { record: { ...fcDealRecord, id: 'D2' } });
    await waitFor(() => expect(valueOf('Emails out')).toBe('1'));
  });

  it('AC-M2: relationshipValueField ties rows by the parent\'s value of that field (the customer\'s deals)', async () => {
    const { dataSource } = mount([
      { label: 'Deals of customer', value: { aggregate: 'count', object: FC_DEAL, relationshipField: 'customer', relationshipValueField: 'customer' } },
    ]);
    // the page record carries the customer EXPANDED; the tie is its stored id
    await waitFor(() => expect(valueOf('Deals of customer')).toBe('2'));
    const [, q] = dataSource.aggregate.mock.calls[0] as unknown as [string, { filter: unknown }];
    expect(q.filter).toEqual([['customer', 'equals', 'C1']]);
  });

  it('AC-M3: daysSince of an aggregate, daysSince of a field, and a currency field', async () => {
    mount([
      { label: 'In stage', format: 'days', value: { daysSince: { aggregate: 'max', object: STAGE_LOG, field: 'started_at', relationshipField: 'deal' } } },
      { label: 'Age', format: 'days', value: { daysSince: { field: 'created_at' } } },
      { label: 'Amount', format: 'currency', value: { field: 'amount' } },
      { label: 'Never', format: 'days', value: { daysSince: { field: 'closed_at' } } },
    ], { record: { ...fcDealRecord, id: 'D1', created_at: '2026-12-04T23:30:00Z', closed_at: null } });
    // 2026-12-10 -> 2026-12-14 = 4 whole days
    await waitFor(() => expect(valueOf('In stage')).toMatch(/^4\b/));
    expect(valueOf('Age')).toMatch(/^10\b/);
    expect(valueOf('Amount')).toBe('$1,200.00');
    // a missing date draws the empty glyph, never 0
    expect(tile('Never')).toHaveAttribute('data-tile-state', 'empty');
    expect(valueOf('Never')).toBe('—');
  });

  it('AC-M4: formats, colour and icon render; the value text is there without colour', async () => {
    mount([
      { label: 'Share', format: 'percent', value: { field: 'share' }, color: 'success', icon: 'trending-up', description: 'of target' },
      { label: 'Opened', format: 'date', value: { field: 'created_at' }, color: 'danger' },
      { label: 'Earlier', format: 'date', value: { field: 'earlier_at' } },
      { label: 'Plain', value: { field: 'employees_count' } },
    ], { record: { ...fcDealRecord, share: 0.256, earlier_at: '2025-03-02T10:00:00Z', created_at: '2026-12-04T10:00:00Z', employees_count: 12345 } });
    await waitFor(() => expect(valueOf('Share')).toBe('25.6%'));
    // the default date face drops the current year and keeps any other
    expect(valueOf('Opened')).toMatch(/Dec\s+4/);
    expect(valueOf('Earlier')).toMatch(/2025/);
    expect(valueOf('Plain')).toBe('12,345');
    const share = tile('Share');
    expect(share).toHaveAttribute('data-color', 'success');
    expect(share.querySelector('[data-icon]')).not.toBeNull();
    expect(within(share).getByText('of target')).toBeInTheDocument();
    // colour is an accent only: no tile's text is empty because of it
    expect(tile('Opened')).toHaveAttribute('data-color', 'danger');
    expect(valueOf('Opened')).not.toBe('');
  });

  it('AC-M5: a reader without read on the tile\'s object sees the refusal state, never 0, and no read is made', async () => {
    const { dataSource } = mount([emailsOut], { reader: asBob });
    await waitFor(() => expect(tile('Emails out')).toHaveAttribute('data-tile-state', 'refused'));
    expect(within(tile('Emails out')).queryByTestId('record-metrics-value')).toBeNull();
    expect(tile('Emails out').textContent).not.toMatch(/\b0\b/);
    expect(dataSource.aggregate).not.toHaveBeenCalled();
  });

  it('AC-M5: a server refusal (403) draws the refusal state, not 0; any other failure draws the error state, not 0', async () => {
    const denied = door({});
    denied.aggregate.mockRejectedValueOnce(Object.assign(new Error('403'), { httpStatus: 403, code: 'PERMISSION_DENIED' }));
    mount([emailsOut], { dataSource: denied });
    await waitFor(() => expect(tile('Emails out')).toHaveAttribute('data-tile-state', 'refused'));
    cleanup();
    const broken = door({});
    broken.aggregate.mockRejectedValueOnce(new Error('boom'));
    mount([emailsOut], { dataSource: broken });
    await waitFor(() => expect(tile('Emails out')).toHaveAttribute('data-tile-state', 'error'));
    expect(tile('Emails out').textContent).not.toMatch(/\b0\b/);
  });

  it('AC-M5: a second organization counts only its own rows (the tile adds no organization of its own)', async () => {
    const orgA = door({ [TOUCH]: TOUCHES });
    const orgB = door({ [TOUCH]: [{ id: 'b1', deal: 'D1', kind: 'email', direction: 'out' }] });
    const a = mount([emailsOut], { dataSource: orgA });
    await waitFor(() => expect(valueOf('Emails out')).toBe('2'));
    a.unmount();
    mount([emailsOut], { dataSource: orgB });
    await waitFor(() => expect(valueOf('Emails out')).toBe('1'));
    const [, q] = orgB.aggregate.mock.calls[0] as unknown as [string, { filter: unknown }];
    expect(JSON.stringify(q.filter)).not.toMatch(/organization/);
  });

  it('reads every tile once, together, and keeps the tile order', async () => {
    const { dataSource } = mount([emailsOut, { label: 'Total', value: { aggregate: 'sum', object: FC_DEAL, field: 'amount', relationshipField: 'customer', relationshipValueField: 'customer' } }]);
    await waitFor(() => expect(valueOf('Total')).toBe('30'));
    expect(dataSource.aggregate).toHaveBeenCalledTimes(2);
    const labels = screen.getAllByTestId('record-metrics-tile').map((t) => t.querySelector('[data-testid="record-metrics-label"]')?.textContent);
    expect(labels).toEqual(['Emails out', 'Total']);
  });
});
