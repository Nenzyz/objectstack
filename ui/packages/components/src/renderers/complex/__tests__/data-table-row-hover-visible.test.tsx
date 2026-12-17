/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The data-table row hover is VISIBLE, in both themes, across the frozen cells.
 *
 * The row used to hover to `bg-muted/40`. In the light theme `--muted` is 94%
 * lightness over a 97% page, so a 40% wash moved the row by about one percent:
 * no one saw it. The sticky cells (selection checkbox, row number, frozen and
 * pinned columns) paint an opaque `bg-background` and suspended the row tint
 * under hover, so those cells never changed at all.
 *
 * The hover is now a `--foreground` wash (dark ink on a light page, light ink
 * on a dark one, so it reads in both) that the row paints as its fill AND hands
 * to the sticky cells through `--os-row-tint`.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import '../data-table';

const WASH = 'color-mix(in_oklab,var(--color-foreground)_6%,transparent)';

function renderTable() {
  const DataTable = ComponentRegistry.get('data-table') as any;
  return render(
    <DataTable
      schema={{
        data: [{ id: '1', name: 'Row one' }, { id: '2', name: 'Row two' }],
        pagination: false,
        searchable: false,
        selectable: true,
        showRowNumbers: true,
        frozenColumns: 1,
        columns: [{ header: 'Name', accessorKey: 'name' }],
      }}
    />,
  );
}

describe('data-table row hover is visible', () => {
  it('the row hovers to a foreground wash, not the near-invisible muted/40', () => {
    renderTable();
    const tr = screen.getByText('Row one').closest('tr') as HTMLTableRowElement;
    expect(tr.className).toContain(`hover:bg-[color-mix(in_oklab,var(--color-foreground)_6%,var(--color-background))]`);
    expect(tr.className).not.toContain('hover:bg-muted/40');
  });

  it('the sticky cells read the same wash through --os-row-tint under hover', () => {
    renderTable();
    const tr = screen.getByText('Row one').closest('tr') as HTMLTableRowElement;
    expect(tr.className).toContain(`hover:[--os-row-tint:${WASH}]`);
    expect(tr.className).not.toContain('hover:[--os-row-tint:transparent]');
    // a sticky cell still layers --os-row-tint over its opaque fill
    const sticky = tr.querySelector('td.sticky') as HTMLElement;
    expect(sticky).not.toBeNull();
    expect(sticky.className).toContain('var(--os-row-tint,transparent)');
  });

  it('a selected row keeps its own fill: the tint stays suspended there', () => {
    renderTable();
    const tr = screen.getByText('Row one').closest('tr') as HTMLTableRowElement;
    expect(tr.className).toContain('data-[state=selected]:[--os-row-tint:transparent]');
  });
});
