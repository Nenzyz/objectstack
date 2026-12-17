/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D3 (AC-L3) — a related-list column may be a one-hop reference path
 * (`customer.industry`), resolved against the CHILD object. The list read
 * expands the first segment under the reader's permissions on the target; a
 * refused value draws the D1b refusal mark; the cell is not sortable.
 * Generic fixture app only (`./fixtures/fcFixtureApp`).
 */
import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RelatedList } from '../RelatedList';
import {
  FC_DEAL,
  asAlice,
  asBob,
  fcCustomerSchema,
  fcDealSchema,
  fcPersonSchema,
} from './fixtures/fcFixtureApp';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => {
  cleanup();
});

const schemas: Record<string, unknown> = {
  fc_fixture_customer: fcCustomerSchema,
  fc_fixture_person: fcPersonSchema,
  [FC_DEAL]: fcDealSchema,
};

const ROWS = [
  {
    id: 'D1',
    name: 'Big deal',
    status: 'open',
    customer: { id: 'C1', name: 'Acme', industry: 'saas' },
    contact: { id: 'P1', name: 'Pat Doe', job_title: 'Buyer' },
  },
  {
    id: 'D2',
    name: 'Small deal',
    status: 'won',
    customer: { id: 'C1', name: 'Acme', industry: 'saas' },
    contact: null,
  },
];

function mount(columns: unknown[], reader = asAlice) {
  const find = vi.fn(async () => ({ data: ROWS, total: ROWS.length }));
  const dataSource = {
    find,
    getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
  };
  const view = render(
    reader(
      <RelatedList
        title="Deals"
        type="table"
        api={FC_DEAL}
        objectName={FC_DEAL}
        referenceField="owner_account"
        parentId="A1"
        pageSize={5}
        columns={columns as never}
        dataSource={dataSource as never}
      />,
    ),
  );
  return { find, ...view };
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

describe('ADR-0168 D3 — reference-path columns (AC-L3)', () => {
  it('the list read expands the path\'s first segment and sends no dotted $select key', async () => {
    const { find } = mount(['name', 'customer.industry']);
    await waitFor(() => expect(find).toHaveBeenCalled());
    const [, query] = find.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(query.$expand).toEqual(['customer']);
    expect(query.$select).toEqual(expect.arrayContaining(['id', 'name', 'customer']));
    expect(query.$select).not.toContain('customer.industry');
  });

  it('draws each row\'s target value under the target field caption', async () => {
    mount(['name', 'customer.industry']);
    expect(await screen.findAllByText('Software')).toHaveLength(2);
    expect(screen.getByText('Industry')).toBeInTheDocument();
  });

  it('a ListColumn label overrides the caption, and the column is not sortable', async () => {
    const { container } = mount(['name', { field: 'customer.industry', label: 'Sector' }]);
    expect(await screen.findByText('Sector')).toBeInTheDocument();
    expect(screen.queryByText('Industry')).toBeNull();
    // Control: a bare column's header sorts (pointer cursor); the path column's does not.
    const nameHead = container.querySelector('th[data-column-key="name"]') as HTMLElement;
    const pathHead = container.querySelector('th[data-column-key="customer.industry"]') as HTMLElement;
    expect(nameHead.className).toContain('cursor-pointer');
    expect(pathHead).not.toBeNull();
    expect(pathHead.className).not.toContain('cursor-pointer');
    expect(container.querySelector('[data-refused]')).toBeNull();
  });

  it('an empty reference draws the empty-value glyph, not the refusal mark', async () => {
    const { container } = mount(['name', 'contact.job_title']);
    expect(await screen.findByText('Buyer')).toBeInTheDocument();
    await settle();
    expect(container.querySelector('[data-refused]')).toBeNull();
    // D2's row has no contact: the cell is the empty-value glyph.
    expect(container.querySelectorAll('[data-slot="empty-value"]').length).toBeGreaterThan(0);
  });

  it('bob (no read on the target object) gets the refusal mark and no value in the DOM', async () => {
    const { container } = mount(['name', 'customer.industry', 'contact.job_title'], asBob);
    expect(await screen.findAllByText('Software')).toHaveLength(2);
    await settle();
    expect(container.querySelector('[data-refused]')).not.toBeNull();
    expect(screen.getAllByText('No access').length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain('Buyer');
  });
});
