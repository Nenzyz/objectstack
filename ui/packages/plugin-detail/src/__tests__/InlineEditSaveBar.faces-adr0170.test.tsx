/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { InlineEditProvider, useInlineEdit, useInlineEditFace, useInlineEditHeaderReporter } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

/**
 * ADR-0170 D3 / Q3 / D9 on the bar: with a `page:header` face mounted the bar
 * stands down while the header's Save is in view and returns when it is not;
 * with no header it is the fallback; Enter saves from a single-line input of
 * the card and from nowhere else (AC-E6, AC-E13).
 */

const saved = { id: 'd1', amount: 10, name: 'Acme', updated_at: 'v1' };

function Fields() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.setField('amount', 11)}>amount-11</button>
      <div data-inline-input="amount"><input aria-label="amount-input" type="text" /></div>
      <div data-inline-input="notes"><textarea aria-label="notes-input" /></div>
      <div data-inline-input="customer" data-inline-picker=""><input aria-label="customer-input" type="text" /></div>
      <div data-inline-input="status"><select aria-label="status-input"><option>a</option></select></div>
      <input aria-label="outside-input" type="text" />
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
    </>
  );
}

/** Stands in for `page:header`: marks the header face mounted and reports visibility. */
const reporter: { report: (v: boolean) => void } = { report: () => {} };
const reportVisible = (v: boolean) => reporter.report(v);
function HeaderStandIn() {
  const report = useInlineEditHeaderReporter(true);
  React.useEffect(() => {
    reporter.report = report;
  }, [report]);
  const face = useInlineEditFace();
  return <span data-testid="face">{face ? JSON.stringify({ saving: face.saving, error: face.error, refusal: face.refusal }) : 'none'}</span>;
}

function mount(opts: { header?: boolean; update?: ReturnType<typeof vi.fn> } = {}) {
  const update = opts.update ?? vi.fn().mockResolvedValue({});
  render(
    <InlineEditProvider canEdit mode="open" baseline={saved}>
      <Fields />
      {opts.header && <HeaderStandIn />}
      <InlineEditSaveBar dataSource={{ update }} objectName="deal" recordId="d1" data={saved} refresh={vi.fn().mockResolvedValue(undefined)} />
    </InlineEditProvider>,
  );
  return { update };
}

afterEach(cleanup);

const stage = () => fireEvent.click(screen.getByText('amount-11'));
const sticky = () => document.querySelector('[data-inline-edit-face="sticky"]');

describe('the sticky bar and the page:header face (ADR-0170 D3, Q3, AC-E6)', () => {
  it('is the fallback when the page has no page:header', () => {
    mount();
    expect(sticky()).toBeNull();
    stage();
    expect(sticky()).not.toBeNull();
  });

  it('stands down while the header face is mounted and its Save is in view', () => {
    mount({ header: true });
    stage();
    expect(sticky()).toBeNull();
    expect(screen.getByTestId('face').textContent).not.toBe('none');
  });

  it("returns when the header's Save scrolls out of view, and leaves when it is back", () => {
    mount({ header: true });
    stage();
    act(() => reportVisible(false));
    expect(sticky()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    act(() => reportVisible(true));
    expect(sticky()).toBeNull();
  });

  it('publishes the refusal of a rejected save for the header to draw', async () => {
    const update = vi.fn().mockRejectedValue(
      Object.assign(new Error('Validation failed'), {
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: 'amount', message: 'Amount must be positive' }] },
      }),
    );
    mount({ header: true, update });
    stage();
    // the header's own Save is not drawn here: the face's command is the bar's, reached through Cmd+Enter
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('face').textContent).toMatch(/Amount must be positive/));
  });

  it('keeps the 409 dialog reachable while the bar stands down', () => {
    mount({ header: true });
    stage();
    // no dialog open, but the bar still mounts the dialog host: nothing to see, nothing thrown
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});

describe('Enter saves from a single-line input of an open card (ADR-0170 D9, AC-E13)', () => {
  const enter = (el: Element, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(el, { key: 'Enter', bubbles: true, ...init });

  it('saves from a single-line text input', async () => {
    const { update } = mount();
    stage();
    const input = screen.getByLabelText('amount-input');
    input.focus();
    enter(input);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  });

  it('does not save during IME composition', async () => {
    const { update } = mount();
    stage();
    const input = screen.getByLabelText('amount-input');
    enter(input, { isComposing: true });
    enter(input, { keyCode: 229 });
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
  });

  it('does not save from a textarea, a select, a picker input or outside the card', async () => {
    const { update } = mount();
    stage();
    for (const label of ['notes-input', 'status-input', 'customer-input', 'outside-input']) {
      enter(screen.getByLabelText(label));
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
  });

  it('does not save while a floating layer is open', async () => {
    const { update } = mount();
    stage();
    const layer = document.createElement('div');
    layer.setAttribute('data-radix-popper-content-wrapper', '');
    document.body.appendChild(layer);
    try {
      enter(screen.getByLabelText('amount-input'));
      await new Promise((r) => setTimeout(r, 20));
      expect(update).not.toHaveBeenCalled();
    } finally {
      layer.remove();
    }
  });

  it('does nothing on a clean card', async () => {
    const { update } = mount();
    enter(screen.getByLabelText('amount-input'));
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
  });

  it("Enter in 'session' mode keeps its own meaning", async () => {
    const update = vi.fn().mockResolvedValue({});
    render(
      <InlineEditProvider canEdit>
        <Fields />
        <InlineEditSaveBar dataSource={{ update }} objectName="deal" recordId="d1" data={saved} refresh={vi.fn()} />
      </InlineEditProvider>,
    );
    fireEvent.click(screen.getByText('amount-11'));
    enter(screen.getByLabelText('amount-input'));
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
  });
});

describe('a create session on an open page (ADR-0170 D3)', () => {
  it('publishes the face from mount, and Esc cancels the insert instead of reverting a field', () => {
    const onCancel = vi.fn();
    render(
      <InlineEditProvider creating canEdit mode="open">
        <Fields />
        <HeaderStandIn />
        <InlineEditSaveBar
          dataSource={{}}
          objectName="deal"
          create={{ values: {}, submit: vi.fn(), onCreated: vi.fn(), onCancel }}
        />
      </InlineEditProvider>,
    );
    expect(screen.getByTestId('face').textContent).not.toBe('none');
    expect(sticky()).toBeNull();
    screen.getByLabelText('amount-input').focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
