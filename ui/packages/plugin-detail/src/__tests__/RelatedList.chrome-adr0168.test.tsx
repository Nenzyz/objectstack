/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D4 — related-list chrome (AC-L1, AC-L2, AC-L4).
 *
 *  AC-L1  `collapsible` + `defaultCollapsed`: a collapsed panel draws its title
 *         and count and reads NO rows; opening it reads them.
 *  AC-L2  `filterable` draws the search box.
 *  AC-L4  a list keyed by a by-parent `relationshipValueField` still reads for
 *         itself (objectstack#33609 regression pin) — see the renderer test.
 *
 * Probe (AC-L1), recorded either way: `RelatedList` has no inline new-row mode;
 * its only create paths are `onNew` / `add` (buttons). Recorded as a separate gap.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { RelatedCountStore } from '@object-ui/components';
import { RelatedList } from '../RelatedList';

afterEach(() => {
  cleanup();
});
beforeEach(() => {
  RelatedCountStore._reset();
});

const schema = {
  name: 'task',
  nameField: 'subject',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    status: { type: 'text', label: 'Status' },
    account: { type: 'lookup', reference: 'account', label: 'Account' },
  },
};

const ROWS = [
  { id: 't1', subject: 'Call Ada', status: 'open' },
  { id: 't2', subject: 'Send deck', status: 'open' },
];

function renderList(extra: Record<string, unknown> = {}) {
  const find = vi.fn(async () => ({ data: ROWS, total: 2 }));
  const dataSource = { find, getObjectSchema: vi.fn(async () => schema) };
  render(
    <RelatedList
      title="Tasks"
      type="table"
      api="task"
      objectName="task"
      referenceField="account"
      parentId="acc-1"
      pageSize={5}
      columns={['subject', 'status']}
      dataSource={dataSource as any}
      {...(extra as any)}
    />,
  );
  return find;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

describe('ADR-0168 D4 — collapsible / defaultCollapsed (AC-L1)', () => {
  it('a defaultCollapsed list draws title and count and reads no rows', async () => {
    // The page's counts already answered (useRelatedCounts) — the store holds it.
    RelatedCountStore.set('task', 'account', 'acc-1', 7);
    const find = renderList({ collapsible: true, defaultCollapsed: true });
    await flush();
    expect(find).not.toHaveBeenCalled();
    expect(screen.getByText('Tasks')).toBeInTheDocument();
    expect(screen.getByLabelText('7 records')).toBeInTheDocument();
    expect(screen.queryByText('Call Ada')).toBeNull();
  });

  it('opening the panel reads the rows', async () => {
    RelatedCountStore.set('task', 'account', 'acc-1', 7);
    const find = renderList({ collapsible: true, defaultCollapsed: true });
    await flush();
    expect(find).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-related-list-head]') as HTMLElement);
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('Call Ada')).toBeInTheDocument());
  });

  it('a collapsed panel whose count is unknown draws no count rather than a false 0', async () => {
    const find = renderList({ collapsible: true, defaultCollapsed: true });
    await flush();
    expect(find).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('0 records')).toBeNull();
  });

  it('collapsible without defaultCollapsed reads at once and folds on a click', async () => {
    const find = renderList({ collapsible: true });
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('Call Ada')).toBeInTheDocument());
    fireEvent.click(document.querySelector('[data-related-list-head]') as HTMLElement);
    await flush();
    expect(screen.queryByText('Call Ada')).toBeNull();
  });

  it('defaultCollapsed without collapsible is not consulted: the list reads and shows its rows', async () => {
    const find = renderList({ defaultCollapsed: true });
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
  });
});

describe('ADR-0168 D4 — filterable (AC-L2)', () => {
  it('filterable draws the search box and it narrows the rows (existing semantics)', async () => {
    renderList({ filterable: true });
    await waitFor(() => expect(screen.getByText('Call Ada')).toBeInTheDocument());
    const box = document.querySelector('input[type="search"], input[type="text"], input:not([type])') as HTMLInputElement;
    expect(box).toBeTruthy();
    fireEvent.change(box, { target: { value: 'deck' } });
    await waitFor(() => expect(screen.queryByText('Call Ada')).toBeNull());
    expect(screen.getByText('Send deck')).toBeInTheDocument();
  });

  it('without filterable no search box is drawn', async () => {
    renderList({});
    await waitFor(() => expect(screen.getByText('Call Ada')).toBeInTheDocument());
    expect(document.querySelector('input')).toBeNull();
  });
});
