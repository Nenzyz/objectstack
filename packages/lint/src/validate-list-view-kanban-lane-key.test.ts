// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0160 D5, Packet SP-FORK2 / AC-K6] Lookup-keyed kanban lanes, judged
// against the bound stack: one test per row of the D5 board table, plus the
// select board left untouched.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import {
  validateListViewFieldRefs,
  LIST_VIEW_KANBAN_LANE_NOT_IDENTIFIER,
  LIST_VIEW_KANBAN_LANE_KEY_MISUSED,
  LIST_VIEW_KANBAN_LANE_KEY_INVALID,
  LIST_VIEW_KANBAN_LANE_COLOR_UNKNOWN,
} from './validate-list-view-field-refs.js';
import { explainRule } from './rule-explanations.js';

type AnyRec = Record<string, unknown>;

const OBJECTS = [
  {
    name: 'sp_deal',
    label: 'Deal',
    fields: {
      name: { type: 'text', label: 'Name' },
      stage: { type: 'lookup', label: 'Stage', reference: 'sp_stage' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
    },
  },
  {
    name: 'sp_stage',
    label: 'Stage',
    fields: {
      code: { type: 'text', label: 'Code', unique: true },
      title: { type: 'text', label: 'Title' },
      tags: { type: 'text', label: 'Tags', unique: true, multiple: true },
      weight: { type: 'number', label: 'Weight', unique: true },
    },
  },
];

const BOARD = (kanban: AnyRec): AnyRec => ({
  name: 'deal_board',
  type: 'kanban',
  data: { provider: 'object', object: 'sp_deal' },
  columns: ['name'],
  kanban: { columns: ['name'], ...kanban },
});
const stackWith = (listView: AnyRec, objects: unknown = OBJECTS): AnyRec => ({
  name: 'probe', objects, views: [{ name: 'sp_deal', object: 'sp_deal', list: listView }],
});
const KEYED = ['LANE_KEY_MISUSED', 'LANE_KEY_INVALID', 'LANE_COLOR_UNKNOWN', 'LANE_NOT_IDENTIFIER'];
const RULES = [
  LIST_VIEW_KANBAN_LANE_NOT_IDENTIFIER, LIST_VIEW_KANBAN_LANE_KEY_MISUSED,
  LIST_VIEW_KANBAN_LANE_KEY_INVALID, LIST_VIEW_KANBAN_LANE_COLOR_UNKNOWN,
];
const found = (kanban: AnyRec, objects?: unknown) =>
  validateListViewFieldRefs(stackWith(BOARD(kanban), objects))
    .filter((f) => RULES.includes(f.rule))
    .map((f) => [f.rule, f.severity, f.path]);

describe('ADR-0160 D5 — lookup-keyed kanban lanes', () => {
  it('a keyed board over a unique text key, with order-prefixed lanes and colors, is silent', () => {
    expect(KEYED.length).toBe(4);
    expect(found({ groupByField: 'stage', laneKey: 'code', lanes: ['1_draft', '2_review'], laneColors: { '1_draft': '#abc' } })).toEqual([]);
  });

  it('lanes on a lookup groupByField without laneKey is an error at lanes', () => {
    expect(found({ groupByField: 'stage', lanes: ['draft'] })).toEqual([
      [LIST_VIEW_KANBAN_LANE_KEY_MISUSED, 'error', 'views[0].list.kanban.lanes'],
    ]);
  });

  it('laneKey on a groupByField that is not a reference is an error', () => {
    expect(found({ groupByField: 'status', laneKey: 'code', lanes: ['open'] })).toEqual([
      [LIST_VIEW_KANBAN_LANE_KEY_MISUSED, 'error', 'views[0].list.kanban.laneKey'],
    ]);
  });

  it('laneKey without lanes is an error', () => {
    expect(found({ groupByField: 'stage', laneKey: 'code' })).toEqual([
      [LIST_VIEW_KANBAN_LANE_KEY_MISUSED, 'error', 'views[0].list.kanban.laneKey'],
    ]);
  });

  it.each([
    ['names no field', 'nope'],
    ['is not unique', 'title'],
    ['is multi-valued', 'tags'],
    ['is not text', 'weight'],
  ])('laneKey that %s is an error', (_why, laneKey) => {
    expect(found({ groupByField: 'stage', laneKey, lanes: ['1_draft'] })).toEqual([
      [LIST_VIEW_KANBAN_LANE_KEY_INVALID, 'error', 'views[0].list.kanban.laneKey'],
    ]);
  });

  it('a lanes entry that is not an identifier, on a board without laneKey, is an error — even with no field map', () => {
    const expected = [[LIST_VIEW_KANBAN_LANE_NOT_IDENTIFIER, 'error', 'views[0].list.kanban.lanes[1]']];
    expect(found({ groupByField: 'status', lanes: ['open', 'In Progress'] })).toEqual(expected);
    expect(found({ groupByField: 'status', lanes: ['open', 'In Progress'] }, [])).toEqual(expected);
  });

  it('the same entry on a keyed board is data, not judged', () => {
    expect(found({ groupByField: 'stage', laneKey: 'code', lanes: ['In Progress', '1_draft'] })).toEqual([]);
  });

  it('a laneColors key that is not a listed lane is an error, on a keyed and on a select board', () => {
    expect(found({ groupByField: 'stage', laneKey: 'code', lanes: ['1_draft'], laneColors: { '2_review': '#fff' } })).toEqual([
      [LIST_VIEW_KANBAN_LANE_COLOR_UNKNOWN, 'error', 'views[0].list.kanban.laneColors.2_review'],
    ]);
    expect(found({ groupByField: 'status', laneColors: { open: '#fff', closed: '#000' } })).toEqual([
      [LIST_VIEW_KANBAN_LANE_COLOR_UNKNOWN, 'error', 'views[0].list.kanban.laneColors.closed'],
    ]);
  });

  it('a select board is unchanged', () => {
    expect(found({ groupByField: 'status', lanes: ['done', 'open'] })).toEqual([]);
  });

  it('a referenced object the stack does not hold is not judged (unknowable)', () => {
    const lone = [OBJECTS[0]];
    expect(found({ groupByField: 'stage', laneKey: 'whatever', lanes: ['1_draft'] }, lone)).toEqual([]);
  });

  it('fails `validate` and `build`, and `os explain` carries each rule', () => {
    const normalized = stackWith(BOARD({ groupByField: 'stage', lanes: ['draft'] }));
    for (const command of ['validate', 'build'] as const) {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_KANBAN_LANE_KEY_MISUSED);
    }
    for (const rule of RULES) expect(explainRule(rule), rule).toBeDefined();
  });
});
