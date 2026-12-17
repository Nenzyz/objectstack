/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D8, the reference half (FC-FORK-FIX2, review F1): a page predicate
 * that reads one hop (`record.stage.code`) must answer the same while the reader
 * edits the reference inline (the draft holds the picked id, not the expanded
 * row) and when the reference is empty.
 */
import { describe, it, expect } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { resolveCellConditions, requiredFieldErrors } from '../fieldConditions';
import { useDraftReferenceRows } from '../draftReferenceRows';
import { fcDealRecord, fcDealSchema } from './fixtures/fcFixtureApp';

const LOST = { id: 'S9', name: 'Lost', code: 'lost' };
const OPEN = { id: 'S1', name: 'Open', code: 'open' };
const base = { ...fcDealRecord, stage: OPEN };
const inputs = (data: Record<string, unknown>, hydrated?: Record<string, { id: string; row: Record<string, unknown> }>) => ({
  data,
  objectSchema: fcDealSchema,
  predicateScope: undefined,
  pageVariables: undefined,
  where: 'test',
  hydratedReferences: hydrated,
});
const cell = (rules: Record<string, unknown>) => [{ name: 'lost_reason', entry: true, ...rules }];

describe('F1 — a draft reference (a bare id) reads through the hydrated picked row', () => {
  const fields = cell({ visibleWhen: "record.stage.code == 'lost'" });

  it('shows the cell when the reader sets stage to lost (row hydrated)', () => {
    const merged = { ...base, stage: 'S9' };
    const state = resolveCellConditions(fields, inputs(merged, { stage: { id: 'S9', row: LOST } }), true);
    expect(state.get('lost_reason')?.visible).toBe(true);
  });

  it('hides the cell when the reader moves a lost deal to an open stage', () => {
    const merged = { ...base, stage: 'S1' };
    const state = resolveCellConditions(fields, inputs(merged, { stage: { id: 'S1', row: OPEN } }), true);
    expect(state.get('lost_reason')?.visible).toBe(false);
  });

  it('refuses the inline save for an entry requiredWhen on the picked stage', () => {
    const errs = requiredFieldErrors({
      fields: cell({ requiredWhen: "record.stage.code == 'lost'" }),
      merged: { ...base, stage: 'S9', status: 'open', lost_reason: '' },
      stored: base,
      objectSchema: fcDealSchema,
      predicateScope: undefined,
      pageVariables: undefined,
      label: (n) => n,
      message: (l) => `${l} is required`,
      where: 'test',
      hydratedReferences: { stage: { id: 'S9', row: LOST } },
    });
    expect(errs.lost_reason).toBeDefined();
  });
});

describe('F1 — a null reference reads null through the hop, and the guard idiom still works', () => {
  it('an unguarded hop on an empty reference is false, not a fault (visibleWhen hides, not shows)', () => {
    const state = resolveCellConditions(cell({ visibleWhen: "record.stage.code == 'lost'" }), inputs({ ...base, stage: null }), false);
    expect(state.get('lost_reason')?.visible).toBe(false);
  });

  it('an unguarded `!=` on an empty reference is true', () => {
    const state = resolveCellConditions(cell({ visibleWhen: "record.stage.code != 'lost'" }), inputs({ ...base, stage: null }), false);
    expect(state.get('lost_reason')?.visible).toBe(true);
  });

  it('the guard idiom keeps `record.stage` null', () => {
    const f = cell({ visibleWhen: "record.stage != null && record.stage.code == 'lost'" });
    expect(resolveCellConditions(f, inputs({ ...base, stage: null }), false).get('lost_reason')?.visible).toBe(false);
    expect(resolveCellConditions(f, inputs({ ...base, stage: LOST }), false).get('lost_reason')?.visible).toBe(true);
    const isNull = cell({ visibleWhen: 'record.stage == null' });
    expect(resolveCellConditions(isNull, inputs({ ...base, stage: null }), false).get('lost_reason')?.visible).toBe(true);
  });

  it('an unguarded requiredWhen on an empty reference does not require', () => {
    const errs = requiredFieldErrors({
      fields: cell({ requiredWhen: "record.stage.code == 'lost'" }),
      merged: { ...base, stage: null, status: 'open', lost_reason: '' },
      stored: base,
      objectSchema: fcDealSchema,
      predicateScope: undefined,
      pageVariables: undefined,
      label: (n) => n,
      message: (l) => `${l} is required`,
      where: 'test',
    });
    expect(errs.lost_reason).toBeUndefined();
  });
});

describe('F1 — useDraftReferenceRows fetches the picked row once', () => {
  it('reads the draft reference through dataSource.findOne and keys it by id', async () => {
    const calls: unknown[][] = [];
    const dataSource = { findOne: async (o: string, id: string) => { calls.push([o, id]); return LOST; } } as any;
    const { result, rerender } = renderHook(
      ({ draft }) => useDraftReferenceRows({ stored: base, draft, objectFields: fcDealSchema.fields, dataSource }),
      { initialProps: { draft: {} as Record<string, unknown> } },
    );
    expect(result.current).toEqual({});
    rerender({ draft: { stage: 'S9' } });
    await waitFor(() => expect(result.current.stage?.row).toMatchObject({ code: 'lost' }));
    expect(result.current.stage?.id).toBe('S9');
    rerender({ draft: { stage: 'S9', notes: 'x' } });
    expect(calls).toEqual([['fc_fixture_stage', 'S9']]);
  });
});
