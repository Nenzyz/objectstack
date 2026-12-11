/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0159 D8 (FF1d, FF-AC11) — the FilterBuilder holds nested groups when the
 * host opts in with `allowGroups`: add a group, toggle a group's AND / OR,
 * negate it (NOT), nest to any depth, edit a row inside it, remove it. A
 * `summary` field is a number to the builder.
 *
 * Off by default: a host that does not opt in draws no group control, so the
 * flat builder every other surface uses is unchanged (FF-AC12).
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FilterBuilder, operatorsForFieldType, type FilterBuilderRowGroup } from '../custom/filter-builder';

const FIELDS = [
  { value: 'type', label: 'Type', type: 'text' },
  { value: 'region', label: 'Region', type: 'text' },
  { value: 'lead_count', label: 'Lead count', type: 'summary' },
];

const row = (id: string, field: string, value: unknown) => ({ id, field, operator: 'equals', value }) as never;

const NESTED = {
  id: 'root',
  logic: 'and',
  conditions: [
    row('r1', 'type', 'a'),
    { id: 'g1', logic: 'or', conditions: [row('r2', 'region', 'eu'), row('r3', 'region', 'na')] },
  ],
} as unknown as FilterBuilderRowGroup;

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1]![0] as any;

describe('FF1d — nested groups in the FilterBuilder', () => {
  it('draws no group control unless the host opts in (FF-AC12)', () => {
    render(<FilterBuilder fields={FIELDS} value={NESTED} onChange={() => {}} />);
    expect(screen.queryByTestId('filter-add-group')).toBeNull();
  });

  it('draws a nested group as its own card with its rows', () => {
    render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={() => {}} />);
    const card = screen.getByTestId('filter-group-g1');
    expect(within(card).getAllByText('OR').length).toBeGreaterThan(0);
    expect(card.querySelectorAll('input').length).toBeGreaterThanOrEqual(2);
  });

  it('Add group appends a group holding one row, and keeps the rest', () => {
    const onChange = vi.fn();
    render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={onChange} />);
    // Every group card has its own control; the root's is the last in the document.
    fireEvent.click(screen.getAllByTestId('filter-add-group').at(-1)!);
    const next = last(onChange);
    expect(next.conditions).toHaveLength(3);
    expect(next.conditions[0].id).toBe('r1');
    const added = next.conditions[2];
    expect(added.logic).toBe('and');
    expect(added.conditions).toHaveLength(1);
    expect(added.conditions[0].field).toBe('type');
  });

  it('NOT negates a group and un-negates it', () => {
    const onChange = vi.fn();
    const { rerender } = render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('filter-group-not-g1'));
    expect(last(onChange).conditions[1]).toMatchObject({ id: 'g1', not: true, logic: 'or' });
    rerender(<FilterBuilder allowGroups fields={FIELDS} value={last(onChange)} onChange={onChange} />);
    expect(screen.getByTestId('filter-group-not-g1')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('filter-group-not-g1'));
    expect(last(onChange).conditions[1].not).toBe(false);
  });

  it("a group's own AND / OR toggle changes that group only", () => {
    const onChange = vi.fn();
    render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={onChange} />);
    fireEvent.click(within(screen.getByTestId('filter-group-g1')).getByTestId('filter-logic-toggle'));
    const next = last(onChange);
    expect(next.logic).toBe('and');
    expect(next.conditions[1].logic).toBe('and');
  });

  it('a row edited inside a group is written inside that group, the tree intact', () => {
    const onChange = vi.fn();
    render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={onChange} />);
    const inputs = within(screen.getByTestId('filter-group-g1')).getAllByRole('textbox');
    fireEvent.change(inputs[0]!, { target: { value: 'apac' } });
    const next = last(onChange);
    expect(next.conditions[0]).toMatchObject({ id: 'r1', value: 'a' });
    expect(next.conditions[1].conditions[0]).toMatchObject({ id: 'r2', value: 'apac' });
    expect(next.conditions[1].conditions[1]).toMatchObject({ id: 'r3', value: 'na' });
  });

  it('a group inside a group inside a group keeps its place', () => {
    const deep = {
      id: 'root', logic: 'and',
      conditions: [{ id: 'g1', logic: 'or', conditions: [{ id: 'g2', logic: 'and', not: true, conditions: [row('r1', 'type', 'a')] }] }],
    } as unknown as FilterBuilderRowGroup;
    const onChange = vi.fn();
    render(<FilterBuilder allowGroups fields={FIELDS} value={deep} onChange={onChange} />);
    expect(screen.getByTestId('filter-group-g2')).toBeInTheDocument();
    expect(screen.getByTestId('filter-group-not-g2')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(screen.getByTestId('filter-group-g2')).getByTestId('filter-add-group'));
    const next = last(onChange);
    expect(next.conditions[0].conditions[0].conditions).toHaveLength(2);
    expect(next.conditions[0].conditions[0].not).toBe(true);
  });

  it('Remove group takes the group and its rows away, nothing else', () => {
    const onChange = vi.fn();
    render(<FilterBuilder allowGroups fields={FIELDS} value={NESTED} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('filter-group-remove-g1'));
    expect(last(onChange).conditions.map((c: any) => c.id)).toEqual(['r1']);
  });

  it('a summary field is a number to the builder: it offers the comparison operators', () => {
    const ops = operatorsForFieldType('summary').map((o) => o.value);
    expect(ops).toEqual(expect.arrayContaining(['equals', 'greater_than', 'less_than']));
    expect(ops).not.toContain('contains');
  });
});
