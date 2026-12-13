// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `kanban.lanes` — the lanes a board draws, in order, as stored option values
 * of `groupByField`.
 *
 * Legs: the key is a MEMBER on both doors an author reaches (the bare block
 * and a list view's `kanban` block), its order survives the parse, absence
 * writes nothing, and the two shapes that can never name a real lane are
 * refused at the key: an empty list, and a display label in place of the
 * stored value. Membership in `groupByField`'s options and a repeated value
 * are judged against the object by `@objectstack/lint`
 * (`validate-list-view-field-refs`), which pins them.
 */

import { describe, it, expect } from 'vitest';
import { KanbanConfigSchema, ListViewSchema } from './view.zod';

const BOARD = { groupByField: 'status', columns: ['subject'] } as const;

/** The HotCRM task board shape: the view filters out completed tasks. */
const TASK_BOARD = {
  type: 'kanban',
  data: { provider: 'object', object: 'crm_task' },
  columns: ['subject', 'priority'],
  filter: [{ field: 'is_completed', operator: 'equals', value: false }],
} as const;

describe('KanbanConfigSchema.lanes', () => {
  it('accepts an ordered lane list as a member and keeps its order', () => {
    // CONTROL — the parser refuses an unknown key on this very block.
    const control = KanbanConfigSchema.safeParse({ ...BOARD, zzUnlikelyBogusKey__: true });
    expect(control.success).toBe(false);
    expect(JSON.stringify(control.error?.issues)).toContain('unrecognized_keys');

    const lanes = ['in_progress', 'not_started', 'waiting'];
    const parsed = KanbanConfigSchema.parse({ ...BOARD, lanes });
    expect(parsed.lanes).toEqual(lanes);
  });

  it('is accepted inside a list view, the shape a stored board takes', () => {
    const result = ListViewSchema.safeParse({
      ...TASK_BOARD,
      kanban: { ...BOARD, lanes: ['not_started', 'in_progress', 'waiting'] },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data?.kanban?.lanes).toEqual(['not_started', 'in_progress', 'waiting']);
  });

  it('writes nothing when omitted, so a board stored before the key parses unchanged', () => {
    const parsed = KanbanConfigSchema.parse(BOARD);
    expect('lanes' in parsed).toBe(false);
  });

  it('refuses an empty list at the key (omitting the key is what draws every option)', () => {
    const result = KanbanConfigSchema.safeParse({ ...BOARD, lanes: [] });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path[0] === 'lanes');
    expect(issue?.code).toBe('too_small');
  });

  it('no longer refuses a display label at parse: the identifier grammar moved to the lint (ADR-0160 Q3)', () => {
    // A keyed board's lanes are key values (`1_draft`), data that need not be
    // identifiers. The grammar for a board WITHOUT `laneKey` is judged by
    // `validate-list-view-field-refs` (`os validate`, the publish gate).
    const parsed = KanbanConfigSchema.parse({ ...BOARD, lanes: ['1_draft', 'In Progress'] });
    expect(parsed.lanes).toEqual(['1_draft', 'In Progress']);
  });

  it('refuses an empty entry and an entry with surrounding whitespace', () => {
    for (const bad of ['', ' padded', 'padded ']) {
      const result = KanbanConfigSchema.safeParse({ ...BOARD, lanes: ['ok', bad] });
      expect(result.success, `lane ${JSON.stringify(bad)}`).toBe(false);
      expect(result.error!.issues[0].path).toEqual(['lanes', 1]);
    }
  });
});

describe('KanbanConfigSchema.laneKey / laneColors (ADR-0160 D4)', () => {
  it('accepts laneKey with order-prefixed key lanes and hex laneColors, keeping order', () => {
    const parsed = KanbanConfigSchema.parse({
      ...BOARD,
      groupByField: 'stage',
      laneKey: 'code',
      lanes: ['1_draft', '2_review', '9_done'],
      laneColors: { '1_draft': '#abc', '9_done': '#00AA55' },
    });
    expect(parsed.laneKey).toBe('code');
    expect(parsed.lanes).toEqual(['1_draft', '2_review', '9_done']);
    expect(parsed.laneColors).toEqual({ '1_draft': '#abc', '9_done': '#00AA55' });
  });

  it('writes neither key when omitted', () => {
    const parsed = KanbanConfigSchema.parse(BOARD);
    expect('laneKey' in parsed).toBe(false);
    expect('laneColors' in parsed).toBe(false);
  });

  it('refuses a laneColors value that is not a hex color', () => {
    const result = KanbanConfigSchema.safeParse({ ...BOARD, laneColors: { new: 'red' } });
    expect(result.success).toBe(false);
  });

  it('is accepted inside a list view', () => {
    const result = ListViewSchema.safeParse({
      ...TASK_BOARD,
      kanban: { ...BOARD, laneKey: 'code', lanes: ['1_draft'] },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});
