/**
 * A related list is a `bg-card` panel, not a transparent one: on a page whose
 * canvas (`--background`) is light gray the list must stand out as a white
 * surface, and in the dark theme take the card surface. Semantic tokens only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import '@object-ui/components';
import { RelatedList } from '../RelatedList';

vi.stubGlobal(
  'fetch',
  vi.fn(async () => ({ ok: true, json: async () => ({ record: { visible: true } }) })),
);
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);

function renderList(rows: unknown[]) {
  const dataSource = {
    getObjectSchema: vi.fn(async () => ({ name: 'item', fields: { name: { type: 'text', label: 'Name' } } })),
    find: vi.fn(async () => ({ data: rows, total: rows.length })),
  };
  return render(
    <RelatedList
      title="Products"
      type="table"
      api="item"
      objectName="item"
      referenceField="parent"
      parentId="P-1"
      dataSource={dataSource as any}
    />,
  );
}

describe('RelatedList surface', () => {
  it('the outer card paints bg-card and never the transparent canvas', async () => {
    const { container } = renderList([{ id: 'a', name: 'Tower' }]);
    await waitFor(() => expect(container.textContent).toContain('Tower'));
    const card = container.firstElementChild as HTMLElement;
    expect(tokens(card)).toContain('bg-card');
    expect(tokens(card)).not.toContain('bg-transparent');
    expect(tokens(card)).not.toContain('bg-white');
  });

  it('its table rows paint bg-card too, and the hover wash stays', async () => {
    const { container } = renderList([{ id: 'a', name: 'Tower' }]);
    await waitFor(() => expect(container.querySelector('tbody tr')).not.toBeNull());
    const tr = container.querySelector('tbody tr')!;
    expect(tokens(tr)).toContain('bg-card');
    expect(tr.className).toContain('hover:bg-[color-mix(in_oklab,var(--color-foreground)_6%,var(--color-card))]');
  });

  it('an empty list is still a bg-card panel', async () => {
    const { container } = renderList([]);
    await waitFor(() => expect(container.firstElementChild).not.toBeNull());
    expect(tokens(container.firstElementChild!)).toContain('bg-card');
  });
});
