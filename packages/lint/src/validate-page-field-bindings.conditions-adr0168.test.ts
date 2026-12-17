// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D8 — the lint half of the conditions: the one-hop rule on predicate
 * paths (AC-C2), and the courtesy `requiredWhen` agreeing with the object (AC-C3).
 * Generic fixture `fc_fixture_deal` → `fc_fixture_stage`.
 */
import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings,
  PAGE_FIELD_PATH_INVALID,
  PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED,
} from './validate-page-field-bindings.js';
import { explainRule } from './rule-explanations.js';

const stack = () => ({
  objects: [
    {
      name: 'fc_fixture_deal',
      fields: {
        name: { type: 'text' },
        status: { type: 'select' },
        stage: { type: 'lookup', reference: 'fc_fixture_stage' },
        contacts: { type: 'lookup', reference: 'fc_fixture_stage', multiple: true },
        amount: { type: 'currency' },
        lost_reason: { type: 'text', requiredWhen: "record.status == 'lost'" },
        approver: { type: 'text' },
        reviewer: { type: 'text' },
        notes: { type: 'text', required: true },
        owner_note: { type: 'text' },
      },
      validations: [
        { name: 'approver_when_big', type: 'script', condition: 'record.amount > 1000 && record.approver == null', fields: ['approver'], message: 'x' },
        { name: 'single', type: 'script', condition: 'false', field: 'reviewer', message: 'x' },
      ],
    },
    { name: 'fc_fixture_stage', fields: { name: { type: 'text' }, code: { type: 'text' }, owner: { type: 'user' } } },
  ],
});

const details = (fields: unknown[], section: Record<string, unknown> = {}) => ({
  type: 'record:details',
  properties: { sections: [{ name: 's', label: 'S', fields, ...section }] },
});
const run = (...components: unknown[]) =>
  validatePageFieldBindings({
    ...stack(),
    pages: [{ name: 'deal_page', object: 'fc_fixture_deal', regions: [{ name: 'main', components }] }],
  });
const only = (f: ReturnType<typeof run>, rule: string) => f.filter((x) => x.rule === rule);

describe('ADR-0168 D8 — predicate paths are one hop, refused by name', () => {
  it('a one-hop read through a reference raises nothing', () => {
    const f = run(details([{ field: 'lost_reason', visibleWhen: "record.stage.code == 'lost'" }], { visibleWhen: "record.stage.code == 'lost'" }));
    expect(only(f, PAGE_FIELD_PATH_INVALID)).toEqual([]);
  });

  it('two hops: refused, naming the path', () => {
    const f = only(run(details([{ field: 'name', visibleWhen: "record.stage.owner.name == 'x'" }])), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('error');
    expect(f[0].message).toContain('record.stage.owner.name');
    expect(f[0].path).toContain('fields[0].visibleWhen');
  });

  it('a section predicate is judged too, and in the envelope spelling', () => {
    const f = only(
      run(details(['name'], { visibleWhen: { dialect: 'cel', source: "record.stage.owner.name == 'x'" } })),
      PAGE_FIELD_PATH_INVALID,
    );
    expect(f).toHaveLength(1);
    expect(f[0].path).toContain('sections[0].visibleWhen');
  });

  it('a second segment that is no field of the referenced object: refused, naming it', () => {
    const f = only(run(details([{ field: 'name', readonlyWhen: "record.stage.missing == 'x'" }])), PAGE_FIELD_PATH_INVALID);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('"missing"');
  });

  it('a first segment that is a multi-value reference: refused', () => {
    expect(only(run(details([{ field: 'name', visibleWhen: "record.contacts.code == 'x'" }])), PAGE_FIELD_PATH_INVALID)).toHaveLength(1);
  });

  it('an own column, a non-reference prefix and `current_user` reads are not paths', () => {
    const f = run(details([{ field: 'name', visibleWhen: "record.status == 'a' && current_user.id != '' && page.tab == 'x'" }]));
    expect(only(f, PAGE_FIELD_PATH_INVALID)).toEqual([]);
  });
});

describe('ADR-0168 D8 — a page requiredWhen the object does not enforce', () => {
  const req = (field: string) => details([{ field, requiredWhen: "record.stage.code == 'lost'" }]);

  it('warns for a field with no requiredWhen, no required and no validation rule', () => {
    const f = only(run(req('owner_note')), PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
    expect(f[0].message).toContain('owner_note');
    expect(f[0].path).toContain('fields[0].requiredWhen');
  });

  it('does not warn when the object declares a requiredWhen, a required, or a validation rule on it', () => {
    for (const field of ['lost_reason', 'notes', 'approver', 'reviewer']) {
      expect(only(run(req(field)), PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED)).toEqual([]);
    }
  });

  it('explains itself', () => {
    expect(explainRule(PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED)).toBeTruthy();
  });
});
