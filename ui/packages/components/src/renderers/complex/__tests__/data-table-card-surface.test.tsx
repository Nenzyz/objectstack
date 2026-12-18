/**
 * The data-table paints the `--card` surface, never the page canvas.
 *
 * A theme may give the page canvas (`--background`) a light gray so white
 * `--card` panels stand out. A table sits on those panels, so its wrapper,
 * header, rows and sticky cells must all paint `bg-card` (white in the light
 * theme, the card surface in the dark one) and the row hover wash must mix
 * over `--card`, so it stays visible. Semantic tokens only: no `bg-white`.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import '../data-table';

function renderTable() {
  const DataTable = ComponentRegistry.get('data-table') as any;
  return render(
    <DataTable
      schema={{
        data: [{ id: '1', name: 'Row one' }],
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

const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);

describe('data-table surface is bg-card', () => {
  it('scroll box, header, header cells, row and sticky cells paint bg-card', () => {
    const { container } = renderTable();
    const box = screen.getByTestId('data-table-scroll-box');
    expect(tokens(box)).toContain('bg-card');
    expect(tokens(container.querySelector('thead')!)).toContain('bg-card');
    container.querySelectorAll('th').forEach((th) => expect(tokens(th)).toContain('bg-card'));
    const tr = screen.getByText('Row one').closest('tr')!;
    expect(tokens(tr)).toContain('bg-card');
    const sticky = tr.querySelectorAll('td.sticky');
    expect(sticky.length).toBeGreaterThan(0);
    sticky.forEach((td) => expect(tokens(td)).toContain('bg-card'));
  });

  it('never paints the page canvas or a hardcoded white', () => {
    const { container } = renderTable();
    for (const el of Array.from(container.querySelectorAll('*'))) {
      const t = tokens(el);
      expect(t).not.toContain('bg-background');
      expect(t).not.toContain('bg-white');
    }
  });

  it('the hover wash mixes over --card and stays a foreground wash', () => {
    renderTable();
    const tr = screen.getByText('Row one').closest('tr')!;
    expect(tr.className).toContain('hover:bg-[color-mix(in_oklab,var(--color-foreground)_6%,var(--color-card))]');
    expect(tr.className).toContain('hover:[--os-row-tint:color-mix(in_oklab,var(--color-foreground)_6%,transparent)]');
  });
});
