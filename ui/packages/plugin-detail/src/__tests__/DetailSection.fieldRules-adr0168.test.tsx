/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D8, the section half: an entry's `visibleWhen` / `readonlyWhen` /
 * `requiredWhen` (page-component environment, one hop through an expanded
 * reference) and the object field's own rules, which inline edit honours
 * (AC-C2, AC-C3 marker, AC-C4 entry, AC-C5, AC-C6).
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DetailSection } from '../DetailSection';
import {
  fcDealRecord,
  fcDealSchema,
  fcPersonSchema,
  fcCustomerSchema,
} from './fixtures/fcFixtureApp';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const lostRecord = { ...fcDealRecord, stage: { id: 'S9', name: 'Lost', code: 'lost' } };
// DetailSection reads `field.label`; `record:details` fills it from the object, so the fixture does too.
const labelled = (f: any) => ({ label: (fcDealSchema.fields as any)[f.name]?.label, ...f });
const sec = (fields: unknown[]) => ({ fields: fields.map(labelled) } as never);
const entry = (e: Record<string, unknown>) => ({ entry: true, ...e });

describe('AC-C2 (D8) — entry visibleWhen reads one hop through an expanded reference', () => {
  const section = sec([
    { name: 'status' },
    entry({ name: 'lost_reason', visibleWhen: "record.stage.code == 'lost'" }),
  ]);

  it('hides the cell on an open stage and shows it on the lost stage', () => {
    render(<DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.queryByText('Lost reason')).toBeNull();
    cleanup();
    render(<DetailSection section={section} data={lostRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.getByText('Lost reason')).toBeInTheDocument();
  });

  it('re-evaluates on a draft change (the merged record DetailView hands the section)', () => {
    const { rerender } = render(<DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.queryByText('Lost reason')).toBeNull();
    rerender(<DetailSection section={section} data={lostRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.getByText('Lost reason')).toBeInTheDocument();
  });
});

describe('AC-C4 (D8) — entry visibleWhen fails open', () => {
  it('an entry naming a missing key shows the field', () => {
    const section = sec([entry({ name: 'lost_reason', visibleWhen: "record.no_such_column == 'x'" })]);
    render(<DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.getByText('Lost reason')).toBeInTheDocument();
  });

  it('a reference that is empty reads null through the hop, so the condition is false and the field is hidden (FC-FORK-FIX2)', () => {
    const section = sec([entry({ name: 'lost_reason', visibleWhen: "record.stage.code == 'lost'" })]);
    render(<DetailSection section={section} data={{ ...fcDealRecord, stage: null }} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(screen.queryByText('Lost reason')).toBeNull();
  });
});

describe('AC-C3 (D8) — entry requiredWhen draws the marker', () => {
  const section = sec([entry({ name: 'lost_reason', requiredWhen: "record.stage.code == 'lost'" })]);
  const markerIn = (c: HTMLElement) => c.querySelector('[data-required="true"]');

  it('marks the cell while the predicate holds (a page rule on a field with no object `required`)', () => {
    const { container } = render(
      <DetailSection section={section} data={{ ...lostRecord, status: 'open' }} objectSchema={fcDealSchema} emptyFields="show" />,
    );
    expect(markerIn(container)).not.toBeNull();
  });

  it('draws no marker on an open deal', () => {
    const { container } = render(<DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} emptyFields="show" />);
    expect(markerIn(container)).toBeNull();
  });
});

describe('AC-C5 (D8) — inline edit honours the object field\'s readonlyWhen and requiredWhen', () => {
  const section = sec([{ name: 'amount' }, { name: 'lost_reason' }, { name: 'status' }]);

  it('offers no inline-edit affordance on a field whose object `readonlyWhen` holds', () => {
    const onEnter = vi.fn();
    render(
      <DetailSection
        section={section}
        data={{ ...fcDealRecord, status: 'won' }}
        objectSchema={fcDealSchema}
        onEnterInlineEdit={onEnter}
      />,
    );
    fireEvent.doubleClick(screen.getByText(/1,200/));
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.doubleClick(screen.getByText('Won'));
    expect(onEnter).toHaveBeenCalledWith('status');
  });

  it('still offers it while the predicate does not hold', () => {
    const onEnter = vi.fn();
    render(
      <DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} onEnterInlineEdit={onEnter} />,
    );
    fireEvent.doubleClick(screen.getByText(/1,200/));
    expect(onEnter).toHaveBeenCalledWith('amount');
  });

  it('a page entry `readonlyWhen` removes the affordance too (OR with the object rule)', () => {
    const onEnter = vi.fn();
    render(
      <DetailSection
        section={sec([entry({ name: 'status', readonlyWhen: "record.stage.code == 'negotiation'" })])}
        data={fcDealRecord}
        objectSchema={fcDealSchema}
        onEnterInlineEdit={onEnter}
      />,
    );
    fireEvent.doubleClick(screen.getByText('Open'));
    expect(onEnter).not.toHaveBeenCalled();
  });

  it('draws the required marker while the object `requiredWhen` holds on the (draft-merged) record', () => {
    const { container, rerender } = render(
      <DetailSection section={section} data={fcDealRecord} objectSchema={fcDealSchema} emptyFields="show" isEditing />,
    );
    expect(container.querySelector('[data-required="true"]')).toBeNull();
    rerender(
      <DetailSection section={section} data={{ ...fcDealRecord, status: 'lost' }} objectSchema={fcDealSchema} emptyFields="show" isEditing />,
    );
    expect(container.querySelector('[data-required="true"]')).not.toBeNull();
  });

  it('an object `visibleWhen` hides the input while editing, and reads as before otherwise', () => {
    const schema = {
      ...fcDealSchema,
      fields: { ...fcDealSchema.fields, notes: { ...fcDealSchema.fields.notes, visibleWhen: "record.status == 'lost'" } },
    };
    const s = sec([{ name: 'notes' }, { name: 'status' }]);
    const data = { ...fcDealRecord, notes: 'n' };
    const { container } = render(<DetailSection section={s} data={data} objectSchema={schema} />);
    expect(container.textContent).toContain('Notes');
    cleanup();
    const edit = render(<DetailSection section={s} data={data} objectSchema={schema} isEditing />);
    expect(edit.container.textContent).not.toContain('Notes');
  });
});

describe('AC-C6 (D8) — inline edit of a lookup applies { $record } filters and lookupAutofill', () => {
  const people = [{ id: 'P2', name: 'Robin Roe', job_title: 'CTO', customer: 'C2' }];
  const makeDataSource = () => ({
    find: vi.fn(async (_object: string, _params?: Record<string, unknown>) => ({ data: people, total: 1 })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) =>
      ({ fc_fixture_person: fcPersonSchema, fc_fixture_customer: fcCustomerSchema } as Record<string, unknown>)[name] ?? null,
    ),
  });
  const section = sec([{ name: 'contact' }, { name: 'customer' }]);

  it('queries persons of the deal\'s customer only', async () => {
    const ds = makeDataSource();
    await act(async () => {
      render(
        <DetailSection
          section={section}
          data={fcDealRecord}
          objectSchema={fcDealSchema}
          objectName="fc_fixture_deal"
          dataSource={ds}
          isEditing
        />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /pat doe|select/i })[0]);
    });
    await waitFor(() => {
      const calls = ds.find.mock.calls.filter((c) => c[0] === 'fc_fixture_person');
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[calls.length - 1][1]?.$filter).toEqual({ customer: 'C1' });
    });
  });

  it('picking a contact fills the (empty) customer from the picked row, as a record form does', async () => {
    const ds = makeDataSource();
    const onFieldChange = vi.fn();
    await act(async () => {
      render(
        <DetailSection
          section={section}
          data={{ ...fcDealRecord, customer: null, contact: null }}
          objectSchema={fcDealSchema}
          objectName="fc_fixture_deal"
          dataSource={ds}
          isEditing
          onFieldChange={onFieldChange}
        />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /select/i })[0]);
    });
    const option = await screen.findByText('Robin Roe');
    await act(async () => {
      fireEvent.click(option);
    });
    expect(onFieldChange).toHaveBeenCalledWith('contact', 'P2');
    expect(onFieldChange).toHaveBeenCalledWith('customer', 'C2');
  });
});
