/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A blank title never makes a lookup show the raw record id: the dropdown
 * option and the selected chip promote a human identifier (`*_number`, `code`,
 * the subtitle column) first, and only then the bare id.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { LookupField } from './LookupField';

const FIELDS = {
  name: { type: 'text' },
  contract_number: { type: 'text' },
  code: { type: 'text' },
  region: { type: 'text' },
};

function makeBackend(rows: Record<string, unknown>[]) {
  return {
    find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })), total: rows.length })),
    findOne: vi.fn(async (_o: string, id: string) => rows.find((r) => r.id === id) ?? null),
    getObjectSchema: vi.fn(async () => ({ name: 'contract', fields: FIELDS })),
  } as any;
}
type Backend = ReturnType<typeof makeBackend>;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function renderLookup(ds: Backend, field: Record<string, unknown>, value: unknown = undefined): void {
  render(
    <SchemaRendererContext.Provider value={{ dataSource: ds } as any}>
      <LookupField
        value={value}
        onChange={() => {}}
        dataSource={ds}
        field={{ reference: 'contract', ...field } as never}
      />
    </SchemaRendererContext.Provider>,
  );
}

async function optionLabels(ds: Backend, field: Record<string, unknown> = {}, n = 1): Promise<string[]> {
  renderLookup(ds, field);
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
  await settle();
  await act(async () => {
    fireEvent.click(screen.getByTestId('lookup-trigger'));
  });
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(n));
  await settle();
  return screen.getAllByRole('option').map((el) => el.getAttribute('title') ?? '');
}

async function chipText(ds: Backend, row: Record<string, unknown>, field: Record<string, unknown> = {}) {
  renderLookup(ds, field, { ...row });
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
  await settle();
}

afterEach(() => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    /* no storage */
  }
});

const ID = 'HNBODgfohUsLpn0n';

describe('LookupField — blank title falls back to an identifier before the raw id', () => {
  it.each([
    ['contract_number', { contract_number: 'CTR-0004' }, 'CTR-0004'],
    ['code', { code: 'AC-9' }, 'AC-9'],
    ['whitespace name', { name: '   ', contract_number: 'CTR-0005' }, 'CTR-0005'],
  ])('dropdown option: %s', async (_n, extra, expected) => {
    const ds = makeBackend([{ id: ID, name: '', ...extra }]);
    expect(await optionLabels(ds)).toEqual([expected]);
  });

  it('dropdown option: the subtitle column when no identifier exists', async () => {
    const ds = makeBackend([{ id: ID, name: null, region: 'EMEA' }]);
    expect(await optionLabels(ds, { descriptionField: 'region' })).toEqual(['EMEA']);
  });

  it('dropdown option: last resort is the id', async () => {
    const ds = makeBackend([{ id: ID, name: '' }]);
    expect(await optionLabels(ds)).toEqual([ID]);
  });

  it('chip: promotes contract_number over the id', async () => {
    const row = { id: ID, name: '', contract_number: 'CTR-0004' };
    await chipText(makeBackend([row]), row);
    expect(screen.getByText('CTR-0004')).toBeInTheDocument();
    expect(screen.queryByText(ID)).toBeNull();
  });

  it('chip: last resort is the id', async () => {
    const row = { id: ID, name: '' };
    await chipText(makeBackend([row]), row);
    expect(screen.getByText(ID)).toBeInTheDocument();
  });
});
