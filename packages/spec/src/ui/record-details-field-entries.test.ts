// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D1 / D1b / D2 / D9: a `record:details` section's `fields[]` item may
 * be an entry object; `emptyFields` takes `'show'`; the block takes `density`.
 * Bare names stay byte for byte.
 */
import { describe, expect, it } from 'vitest';
import { RecordDetailsProps } from './component.zod';

const section = (fields: unknown[]) => ({ sections: [{ name: 's', label: 'S', fields }] });
const parse = (fields: unknown[]) => RecordDetailsProps.safeParse(section(fields));

describe('ADR-0168 D1: record:details field entries', () => {
  it('keeps bare names byte for byte', () => {
    const r = RecordDetailsProps.parse(section(['amount', 'status']));
    expect(r.sections?.[0].fields).toEqual(['amount', 'status']);
  });

  it('accepts an entry beside bare names, with a string or an inline locale-map label', () => {
    const r = RecordDetailsProps.parse(section([
      'status',
      { field: 'amount', label: { en: 'Deal size', uk: 'Розмір угоди' } },
      { field: 'name', label: 'Name', hideLabel: true, colSpan: 2, readonly: true },
      { field: 'notes', span: 'full' },
    ]));
    expect(r.sections?.[0].fields).toHaveLength(4);
  });

  it('accepts a one-hop path as an entry field and as a bare name', () => {
    expect(parse(['customer.web', { field: 'contact.job_title' }]).success).toBe(true);
  });

  it('refuses unknown entry keys, naming the key', () => {
    const r = parse([{ field: 'amount', lable: 'x' }]);
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues)).toMatch(/lable/);
  });

  it('refuses an entry without a field', () => {
    expect(parse([{ label: 'x' }]).success).toBe(false);
  });

  it('bounds colSpan to 1-4 and span to "full"', () => {
    expect(parse([{ field: 'a', colSpan: 4 }]).success).toBe(true);
    expect(parse([{ field: 'a', colSpan: 5 }]).success).toBe(false);
    expect(parse([{ field: 'a', colSpan: 0 }]).success).toBe(false);
    expect(parse([{ field: 'a', span: 'wide' }]).success).toBe(false);
  });

  it('leaves colSpan beside span to the lint (a refinement would be dropped from the published schema)', () => {
    expect(parse([{ field: 'a', colSpan: 2, span: 'full' }]).success).toBe(true);
  });

  it('keeps the block-level `fields` and `hideFields` string arrays', () => {
    expect(RecordDetailsProps.safeParse({ fields: [{ field: 'a' }] }).success).toBe(false);
    expect(RecordDetailsProps.safeParse({ hideFields: [{ field: 'a' }] }).success).toBe(false);
  });
});

describe("ADR-0168 D2 / D9: emptyFields 'show' and density", () => {
  it("accepts emptyFields 'show' beside the three existing modes", () => {
    for (const m of ['per-section', 'header-toggle', 'edit-only', 'show']) {
      expect(RecordDetailsProps.safeParse({ emptyFields: m }).success).toBe(true);
    }
    expect(RecordDetailsProps.safeParse({ emptyFields: 'always' }).success).toBe(false);
  });

  it('density takes comfortable | compact and has no schema default', () => {
    expect(RecordDetailsProps.safeParse({ density: 'compact' }).success).toBe(true);
    expect(RecordDetailsProps.safeParse({ density: 'comfortable' }).success).toBe(true);
    expect(RecordDetailsProps.safeParse({ density: 'dense' }).success).toBe(false);
    expect(Object.keys(RecordDetailsProps.parse({ inlineEdit: true }))).not.toContain('density');
  });
});

describe('ADR-0168 D8: conditional state on sections and entries', () => {
  it('takes visibleWhen on an enumerated section', () => {
    const r = RecordDetailsProps.safeParse({
      sections: [{ name: 's', label: 'S', fields: ['a'], visibleWhen: "record.status == 'lost'" }],
    });
    expect(r.success).toBe(true);
  });

  it('refuses visibleWhen beside a group reference, naming the key (the group owns it)', () => {
    const r = RecordDetailsProps.safeParse({
      sections: [{ group: 'contact_info', visibleWhen: "record.status == 'lost'" }],
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues)).toMatch(/visibleWhen/);
  });

  it('takes visibleWhen, requiredWhen and readonlyWhen on an entry', () => {
    const r = parse([
      {
        field: 'lost_reason',
        visibleWhen: "record.stage.code == 'lost'",
        requiredWhen: "record.stage.code == 'lost'",
        readonlyWhen: "record.status == 'won'",
      },
    ]);
    expect(r.success).toBe(true);
  });

  it('refuses a misspelt condition key on an entry', () => {
    const r = parse([{ field: 'a', visibleWen: 'true' }]);
    expect(r.success).toBe(false);
  });
});
