/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

/**
 * ADR-0170 D2/D3 on the sticky bar (AC-E2, AC-E3, AC-E4, AC-E13 Esc, AC-E14):
 * the bar is keyed on `holdsDraft`, the write carries the changed keys only, a
 * Cancel keeps an open card editing, a lock arriving while dirty disables Save
 * with a reason, and Esc reverts the focused field alone.
 */

const saved = { id: 'd1', amount: 10, name: 'Acme', updated_at: 'v1' };

function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <span data-testid="editing">{String(inline.editing)}</span>
      <button onClick={() => inline.setField('amount', 11)}>amount-11</button>
      <button onClick={() => inline.setField('amount', 10)}>amount-10</button>
      <button onClick={() => inline.setField('name', 'Beta')}>name-beta</button>
      <div data-inline-input="amount"><input aria-label="amount-input" /></div>
      <div data-inline-input="name"><input aria-label="name-input" /></div>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
    </>
  );
}

function mount(opts: { mode?: 'open' | 'session'; canEdit?: boolean; update?: ReturnType<typeof vi.fn>; locked?: boolean } = {}) {
  const update = opts.update ?? vi.fn().mockResolvedValue({});
  const tree = (canEdit: boolean) => (
    <InlineEditProvider canEdit={canEdit} mode={opts.mode ?? 'open'} baseline={saved}>
      <Harness />
      <InlineEditSaveBar
        dataSource={{ update }}
        objectName="deal"
        recordId="d1"
        data={saved}
        refresh={vi.fn().mockResolvedValue(undefined)}
        locked={opts.locked}
      />
    </InlineEditProvider>
  );
  const r = render(tree(opts.canEdit ?? true));
  return { ...r, update, setCanEdit: (v: boolean) => r.rerender(tree(v)) };
}

const click = (label: string) => fireEvent.click(screen.getByText(label));
const saveBtn = () => screen.queryByRole('button', { name: 'Save' });

describe('InlineEditSaveBar on an open card', () => {
  it('draws nothing on a clean card and the bar once a change is staged (AC-E2)', () => {
    mount();
    expect(saveBtn()).toBeNull();
    click('amount-11');
    expect(saveBtn()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    click('amount-10');
    expect(saveBtn()).toBeNull();
  });

  it('Save sends the changed keys only with ifMatch, then the card is clean and still editing (AC-E3)', async () => {
    const { update } = mount();
    click('amount-11');
    fireEvent.click(saveBtn()!);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('deal', 'd1', { amount: 11 }, { ifMatch: 'v1' });
    await waitFor(() => expect(saveBtn()).toBeNull());
    expect(screen.getByTestId('editing').textContent).toBe('true');
    expect(screen.getByTestId('draft').textContent).toBe('{}');
  });

  it('Cancel restores the card and stays editing (AC-E4)', () => {
    const { update } = mount();
    click('amount-11');
    click('name-beta');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('draft').textContent).toBe('{}');
    expect(screen.getByTestId('editing').textContent).toBe('true');
    expect(update).not.toHaveBeenCalled();
  });

  it('a lock arriving while dirty disables Save with a reason; Cancel still works (AC-E4)', () => {
    const { setCanEdit } = mount();
    click('amount-11');
    setCanEdit(false);
    const save = saveBtn()!;
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(save.getAttribute('title')).toMatch(/can no longer be edited/i);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(saveBtn()).toBeNull();
  });

  it('Cmd+Enter saves while dirty', async () => {
    const { update } = mount();
    click('amount-11');
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  });

  it('Esc reverts only the focused field and never discards the card (Q2, AC-E13)', () => {
    mount();
    click('amount-11');
    click('name-beta');
    screen.getByLabelText('amount-input').focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('draft').textContent).toBe('{"name":"Beta"}');
    expect(saveBtn()).not.toBeNull();
    // focus outside any field: Esc changes nothing
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('draft').textContent).toBe('{"name":"Beta"}');
  });
});

describe("InlineEditSaveBar in 'session' mode keeps its behaviour", () => {
  it('Esc cancels the whole session as before', () => {
    mount({ mode: 'session' });
    click('amount-11');
    // a session needs enter(): a staged key keeps it editing
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('draft').textContent).toBe('{}');
  });

  it('a draft key equal to the saved value is not written (changed keys only)', async () => {
    const update = vi.fn().mockResolvedValue({});
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update }} objectName="deal" recordId="d1" data={saved} refresh={vi.fn()} />
      </InlineEditProvider>,
    );
    // no baseline on the provider: both keys are staged, one equals the saved value
    click('amount-10');
    click('name-beta');
    fireEvent.click(saveBtn()!);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('deal', 'd1', { name: 'Beta' }, { ifMatch: 'v1' });
  });
});
