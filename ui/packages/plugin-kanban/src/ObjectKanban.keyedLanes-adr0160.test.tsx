/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0160 S2 (Packet SP-FORK2) — a board over a lookup: `laneKey`, key-valued
 * lanes, `laneColors`, and the pre-drop prompt of a `script` rule that reads
 * the TARGET stage record. AC-K1 … AC-K5.
 *
 * Harness: as `ObjectKanban.requiredWhenPrompt.test.tsx` (the board's real
 * `onDragEnd` captured from a wrapping `DndContext`); the data source answers
 * the stage object and the deal object separately, and applies the second
 * organization's ids so the same page metadata is judged on both.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, act, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerAllFields } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';
import { ObjectKanban } from './ObjectKanban';
import './KanbanImpl';

const dnd = vi.hoisted(() => ({ onDragEnd: undefined as undefined | ((event: unknown) => void) }));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  const ReactMod = await import('react');
  const Capturing = (props: Record<string, unknown>) => {
    dnd.onDragEnd = props.onDragEnd as (event: unknown) => void;
    return ReactMod.createElement(actual.DndContext, props as never);
  };
  return { ...actual, DndContext: Capturing };
});
registerAllFields();

const STAGES = [
  { id: 'st-new', code: '1_new', name: 'New', is_final: false, is_won: false },
  { id: 'st-work', code: '2_work', name: 'Working', is_final: false, is_won: false },
  { id: 'st-won', code: '8_won', name: 'Won', is_final: true, is_won: true },
  { id: 'st-lost', code: '9_lost', name: 'Lost', is_final: true, is_won: false },
];
const DEAL_DEF = {
  name: 'sp_fixture_deal',
  fields: {
    name: { type: 'text', label: 'Name' },
    stage: { type: 'lookup', label: 'Stage', reference: 'sp_fixture_stage' },
    close_reason: { type: 'text', label: 'Close reason' },
  },
  validations: [
    {
      type: 'script', name: 'lost_needs_reason', message: 'A lost deal needs a close reason', severity: 'error',
      fields: ['close_reason'],
      condition: 'record.stage.is_final && !record.stage.is_won && !has(record.close_reason)',
    },
  ],
};
const STAGE_DEF = { name: 'sp_fixture_stage', fields: { code: { type: 'text', unique: true }, name: { type: 'text' } }, nameField: 'name' };

function makeDataSource(opts: { stages?: typeof STAGES; deals?: unknown[]; update?: ReturnType<typeof vi.fn>; fail?: boolean } = {}) {
  const stages = opts.stages ?? STAGES;
  return {
    getObjectSchema: vi.fn(async (o: string) => (o === 'sp_fixture_stage' ? STAGE_DEF : DEAL_DEF)),
    find: vi.fn(async (o: string, params?: any) => {
      if (o === 'sp_fixture_stage') {
        if (opts.fail) throw new Error('forbidden');
        const keys: string[] = params?.$filter?.$or?.[0]?.code?.$in ?? params?.$filter?.code?.$in ?? [];
        return { data: stages.filter((s) => keys.includes(s.code)) };
      }
      return { data: opts.deals ?? [{ id: 'd1', name: 'Acme', stage: 'st-new' }] };
    }),
    update: opts.update ?? vi.fn(async () => ({ id: 'd1' })),
  } as unknown as DataSource;
}

const schema = (o: Record<string, unknown> = {}) => ({
  type: 'object-kanban',
  objectName: 'sp_fixture_deal',
  groupBy: 'stage',
  cardTitle: 'name',
  laneKey: 'code',
  columns: ['1_new', '2_work', '8_won', '9_lost', '7_ghost'].map((k) => ({ id: k, title: k })),
  laneColors: { '1_new': '#3366ff' },
  ...o,
}) as never;

const lanes = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[role="group"][aria-label]'));
const laneNamed = (c: HTMLElement, name: string) => lanes(c).find((l) => l.getAttribute('aria-label') === name);

async function mount(ds: DataSource, s = schema(), data?: unknown[]) {
  const r = render(<ObjectKanban schema={s} dataSource={ds} {...(data ? { data } : {})} />);
  await waitFor(() => expect(laneNamed(r.container, 'New')).toBeDefined());
  return r;
}
const drop = async (to: string) => {
  await act(async () => { dnd.onDragEnd!({ active: { id: 'd1' }, over: { id: to } }); });
};

beforeEach(() => { dnd.onDragEnd = undefined; });
afterEach(cleanup);

describe('keyed lanes (AC-K1…K3, K5)', () => {
  it('AC-K1 draws every listed lane in order, titled with the record names, empty lanes included, with the accent', async () => {
    const { container } = await mount(makeDataSource());
    const names = lanes(container).map((l) => l.getAttribute('aria-label'));
    expect(names.filter((n) => n !== 'Uncategorized').slice(0, 4)).toEqual(['New', 'Working', 'Won', 'Lost']);
    expect(laneNamed(container, 'Won')!.textContent).not.toContain('Acme');
    const accent = container.querySelector('[data-kanban-lane-accent="#3366ff"]');
    expect(accent).toBeTruthy();
    expect(laneNamed(container, 'New')!.contains(accent)).toBe(true);
  });

  it('draws a key with no record as a disabled "not configured" lane that is not a drop target', async () => {
    const update = vi.fn(async () => ({ id: 'd1' }));
    const { container } = await mount(makeDataSource({ update }));
    const ghost = lanes(container).find((l) => (l.getAttribute('aria-label') ?? '').startsWith('7_ghost'))!;
    expect(ghost.getAttribute('aria-label')).toContain('not configured');
    await drop(ghost.getAttribute('id') ?? '__lane_not_configured__:7_ghost');
    await drop('__lane_not_configured__:7_ghost');
    expect(update).not.toHaveBeenCalled();
  });

  it('AC-K2 buckets a stored id raw or expanded; an unlisted stage lands in Uncategorized', async () => {
    const deals = [
      { id: 'd1', name: 'Raw', stage: 'st-new' },
      { id: 'd2', name: 'Expanded', stage: { id: 'st-work', name: 'Working' } },
      { id: 'd3', name: 'Elsewhere', stage: 'st-other' },
    ];
    const { container } = await mount(makeDataSource({ deals }), schema(), deals);
    expect(laneNamed(container, 'New')!.textContent).toContain('Raw');
    expect(laneNamed(container, 'Working')!.textContent).toContain('Expanded');
    expect(laneNamed(container, 'Uncategorized')!.textContent).toContain('Elsewhere');
  });

  it('AC-K3 a drop writes the target lane id; another organization (other ids) writes its own', async () => {
    for (const [org, stages] of [['a', STAGES], ['b', STAGES.map((s) => ({ ...s, id: `b-${s.id}` }))]] as const) {
      cleanup();
      const update = vi.fn(async () => ({ id: 'd1' }));
      await mount(makeDataSource({ stages, update, deals: [{ id: 'd1', name: 'Acme', stage: org === 'a' ? 'st-new' : 'b-st-new' }] }));
      await drop(org === 'a' ? 'st-work' : 'b-st-work');
      await waitFor(() => expect(update).toHaveBeenCalledWith('sp_fixture_deal', 'd1', { stage: org === 'a' ? 'st-work' : 'b-st-work' }));
    }
  });

  it('an unreadable stage object draws the lanes titled with their keys, none droppable', async () => {
    const update = vi.fn();
    const r = render(<ObjectKanban schema={schema()} dataSource={makeDataSource({ fail: true, update })} />);
    await waitFor(() => expect(lanes(r.container).some((l) => (l.getAttribute('aria-label') ?? '').startsWith('1_new'))).toBe(true));
    await drop('st-new');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('the target-stage rule prompt (AC-K4)', () => {
  it('prompts for the close reason before a drop on a lost stage, writes both in ONE PATCH; Cancel writes nothing', async () => {
    const update = vi.fn(async () => ({ id: 'd1' }));
    await mount(makeDataSource({ update }));
    await drop('st-lost');
    const dialog = await screen.findByRole('dialog');
    expect(update).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Close reason')).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' })); });
    expect(update).not.toHaveBeenCalled();

    await drop('st-lost');
    const again = await screen.findByRole('dialog');
    fireEvent.change(within(again).getByRole('textbox'), { target: { value: 'Went silent' } });
    await act(async () => { fireEvent.click(within(again).getByRole('button', { name: 'Move card' })); });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('sp_fixture_deal', 'd1', { stage: 'st-lost', close_reason: 'Went silent' });
  });

  it('does not prompt for a drop on a stage the rule does not fire for', async () => {
    const update = vi.fn(async () => ({ id: 'd1' }));
    await mount(makeDataSource({ update }));
    await drop('st-won');
    await waitFor(() => expect(update).toHaveBeenCalledWith('sp_fixture_deal', 'd1', { stage: 'st-won' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

// [ADR-0169 D3, AC-F7] A board over a lookup titles its lanes with whatever name
// the keyed read returns. Record data is served in the reader's locale by the
// server, so a uk reader's read returns the uk names and the board needs no
// change of its own: the same renderer, fed the two answers, draws each.
describe('lane titles follow the language the server served (ADR-0169 AC-F7)', () => {
  const UK_STAGES = [
    { id: 'st-new', code: '1_new', name: 'Новий', is_final: false, is_won: false },
    { id: 'st-work', code: '2_work', name: 'В роботі', is_final: false, is_won: false },
    { id: 'st-won', code: '8_won', name: 'Виграно', is_final: true, is_won: true },
    { id: 'st-lost', code: '9_lost', name: 'Програно', is_final: true, is_won: false },
  ];

  it('draws the uk names for a uk reader and the en names for an en reader', async () => {
    const uk = render(<ObjectKanban schema={schema()} dataSource={makeDataSource({ stages: UK_STAGES })} />);
    await waitFor(() => expect(laneNamed(uk.container, 'Новий')).toBeDefined());
    expect(lanes(uk.container).map((l) => l.getAttribute('aria-label')).filter((n) => n !== 'Uncategorized').slice(0, 4))
      .toEqual(['Новий', 'В роботі', 'Виграно', 'Програно']);
    cleanup();
    const en = await mount(makeDataSource());
    expect(laneNamed(en.container, 'Новий')).toBeUndefined();
    expect(laneNamed(en.container, 'New')).toBeDefined();
  });
});
