// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0170 D6 (AC-E9): a record page's staged draft registers the unsaved-edits
 * leave guard, and the drawer's own exits that are not links go through it:
 * closing the drawer and stepping it to another row. A clean page asks nothing.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import { RecordStackDrawer, useRecordDrawerStack } from '../recordDrawerStack';
import { registerUnsavedEdits } from '../../chrome/unsavedEdits';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom has no `window.confirm`; the guard asks through it. */
function stubConfirm(answer: boolean) {
  const confirm = vi.fn(() => answer);
  window.confirm = confirm as unknown as typeof window.confirm;
  return confirm;
}

const OBJECTS = [{ name: 'crm_lead', label: 'Lead' }];
const ROWS = ['L-1', 'L-2', 'L-3'];

function ListHost({ onClose }: { onClose: () => void }) {
  const [recordId, setRecordId] = React.useState('L-2');
  const root = React.useMemo(() => ({ objectName: 'crm_lead', recordId, siblings: ROWS }), [recordId]);
  const stack = useRecordDrawerStack({ root, onRootStep: setRecordId });
  return (
    <RecordStackDrawer
      stack={stack}
      open
      objects={OBJECTS}
      onClose={onClose}
      renderRecord={(level) => <div data-testid="record-body">{level.recordId}</div>}
    />
  );
}

function mount(onClose = vi.fn()) {
  render(
    <MemoryRouter>
      <ListHost onClose={onClose} />
    </MemoryRouter>,
  );
  return { onClose };
}

const body = () => screen.getByTestId('record-body').textContent;
const closeButton = () => screen.getAllByRole('button', { name: /close/i })[0];

describe('the drawer leaves through the unsaved-edits guard (ADR-0170 D6)', () => {
  it('a clean page closes and steps without a prompt', () => {
    const confirm = stubConfirm(false);
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Next record' }));
    expect(body()).toBe('L-3');
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a dirty page asks before a step, and a refusal keeps the row', () => {
    const release = registerUnsavedEdits('Discard changes?');
    const confirm = stubConfirm(false);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Next record' }));
    expect(confirm).toHaveBeenCalledWith('Discard changes?');
    expect(body()).toBe('L-2');
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next record' }));
    expect(body()).toBe('L-3');
    act(() => release());
  });

  it('a dirty page asks before the drawer closes, and a refusal keeps it open', () => {
    const release = registerUnsavedEdits('Discard changes?');
    const confirm = stubConfirm(false);
    const { onClose } = mount();
    fireEvent.click(closeButton());
    expect(confirm).toHaveBeenCalledWith('Discard changes?');
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => release());
  });
});
