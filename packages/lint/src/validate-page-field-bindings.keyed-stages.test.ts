// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0160 D5, the path half: one test per row of the table, on the fixture
 * pair `sp_fixture_deal` → `sp_fixture_stage`.
 */
import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings,
  PAGE_PATH_STAGEKEY_INVALID,
  PAGE_PATH_STAGES_UNKEYED,
  PAGE_PATH_STAGE_DUPLICATE,
  PAGE_PATH_ALTERNATIVE_INVALID,
} from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = (over: { stageCode?: Record<string, unknown>; stageObject?: boolean } = {}) => ({
  objects: [
    {
      name: 'sp_fixture_deal',
      fields: {
        name: { type: 'text' },
        stage: { type: 'lookup', reference: 'sp_fixture_stage' },
        phase: { type: 'select', options: [{ value: 'a', label: 'A' }] },
      },
    },
    ...(over.stageObject === false
      ? []
      : [{
          name: 'sp_fixture_stage',
          fields: {
            code: over.stageCode ?? { type: 'text', unique: true },
            name: { type: 'text' },
            tags: { type: 'text', multiple: true },
            rank: { type: 'number' },
          },
        }]),
  ],
});

const pageWithPath = (properties: Record<string, unknown>) => ({
  pages: [{
    name: 'deal_detail',
    object: 'sp_fixture_deal',
    regions: [{ name: 'main', components: [{ type: 'record:path', properties }] }],
  }],
});

const run = (s: Record<string, unknown>, properties: Record<string, unknown>) =>
  validatePageFieldBindings({ ...s, ...pageWithPath(properties) });
const only = (findings: ReturnType<typeof run>, rule: string) => findings.filter((f) => f.rule === rule);

const GOOD = {
  statusField: 'stage',
  stageKey: 'code',
  stages: [
    { value: 'new' },
    { value: 'won', terminal: 'won' },
    { value: 'lost', terminal: 'lost', alternativeOf: 'won' },
  ],
};

describe('ADR-0160 D5 — record:path over a reference field', () => {
  it('a well-formed keyed path raises nothing', () => {
    expect(run(stack(), GOOD)).toEqual([]);
  });

  it('a select path with no new keys is untouched, repeated values included', () => {
    expect(run(stack(), { statusField: 'phase', stages: [{ value: 'a', label: 'A' }, { value: 'a', label: 'A' }] })).toEqual([]);
  });

  it('stageKey on a statusField that is not a reference is an error', () => {
    const f = only(run(stack(), { statusField: 'phase', stageKey: 'code' }), PAGE_PATH_STAGEKEY_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].path).toBe('pages[0].regions[0].components[0].properties.stageKey');
    expect(f[0].message).toContain('not a lookup or master_detail');
  });

  it('a reference statusField with authored stages and no stageKey is an error', () => {
    const f = only(run(stack(), { statusField: 'stage', stages: [{ value: 'new' }] }), PAGE_PATH_STAGES_UNKEYED);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
  });

  it('a reference statusField with no stages and no stageKey is not this rule\'s business', () => {
    expect(only(run(stack(), { statusField: 'stage' }), PAGE_PATH_STAGES_UNKEYED)).toEqual([]);
  });

  it('stageKey naming no field of the referenced object is an error', () => {
    const f = only(run(stack(), { ...GOOD, stageKey: 'cod' }), PAGE_PATH_STAGEKEY_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('names no field of "sp_fixture_stage"');
  });

  it('stageKey on a non-text field is an error', () => {
    const f = only(run(stack(), { ...GOOD, stageKey: 'rank' }), PAGE_PATH_STAGEKEY_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('single-valued text');
  });

  it('stageKey on a multi-value text field is an error', () => {
    expect(only(run(stack(), { ...GOOD, stageKey: 'tags' }), PAGE_PATH_STAGEKEY_INVALID)).toHaveLength(1);
  });

  it('stageKey on a field that is not unique is an error', () => {
    const f = only(run(stack({ stageCode: { type: 'text' } }), GOOD), PAGE_PATH_STAGEKEY_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('not unique');
  });

  it.each([[true], ['organization'], ['global']])('unique: %s is a key', (unique) => {
    expect(run(stack({ stageCode: { type: 'text', unique } }), GOOD)).toEqual([]);
  });

  it('a referenced object this stack does not declare is unknowable and skipped', () => {
    expect(run(stack({ stageObject: false }), GOOD)).toEqual([]);
  });

  it('a stage value listed twice on a keyed path is an error', () => {
    const f = only(run(stack(), { ...GOOD, stages: [{ value: 'new' }, { value: 'new' }] }), PAGE_PATH_STAGE_DUPLICATE);
    expect(f).toHaveLength(1);
    expect(f[0].path).toBe('pages[0].regions[0].components[0].properties.stages[1].value');
  });

  describe('alternativeOf', () => {
    const alt = (stages: unknown[]) => only(run(stack(), { ...GOOD, stages }), PAGE_PATH_ALTERNATIVE_INVALID);

    it('naming an unlisted stage', () => {
      expect(alt([{ value: 'new', alternativeOf: 'ghost' }])).toHaveLength(1);
    });
    it('naming itself', () => {
      expect(alt([{ value: 'new', alternativeOf: 'new' }])).toHaveLength(1);
    });
    it('naming a stage that is itself an alternative (a chain)', () => {
      const f = alt([{ value: 'a' }, { value: 'b', alternativeOf: 'a' }, { value: 'c', alternativeOf: 'b' }]);
      expect(f).toHaveLength(1);
      expect(f[0].path).toContain('stages[2]');
    });
    it('on a won stage', () => {
      expect(alt([{ value: 'a' }, { value: 'w', terminal: 'won', alternativeOf: 'a' }])).toHaveLength(1);
    });
    it('a lost stage whose alternativeOf is not a won stage', () => {
      expect(alt([{ value: 'a' }, { value: 'l', terminal: 'lost', alternativeOf: 'a' }])).toHaveLength(1);
    });
    it('a lost alternative of the won stage, and a non-terminal alternative, are fine', () => {
      expect(alt([
        { value: 'a' },
        { value: 'a2', alternativeOf: 'a' },
        { value: 'w', terminal: 'won' },
        { value: 'l', terminal: 'lost', alternativeOf: 'w' },
      ])).toEqual([]);
    });
  });

  it('every new id has an explanation', () => {
    for (const id of [PAGE_PATH_STAGEKEY_INVALID, PAGE_PATH_STAGES_UNKEYED, PAGE_PATH_STAGE_DUPLICATE, PAGE_PATH_ALTERNATIVE_INVALID]) {
      expect(explainRule(id)).toBeTruthy();
    }
  });
});
