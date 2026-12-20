/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';
import { InlineFieldInput } from '../InlineFieldInput';

/**
 * ADR-0170 D2/D9 — a record whose select holds a value its options no longer
 * offer opens CLEAN. The select widget clears such a value on mount; on an
 * `'open'` card that mount is page load, so the clear must not reach the
 * session until the user touches the input.
 */

const field = {
  name: 'stage',
  type: 'select',
  label: 'Stage',
  options: [
    { value: 'new', label: 'New' },
    { value: 'won', label: 'Won' },
  ],
};
const saved = { stage: 'retired_stage' };

beforeAll(() => {
  // Radix Select leans on pointer capture and scrollIntoView, absent in jsdom.
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    scrollIntoView: () => {},
  });
});

function Card() {
  const inline = useInlineEdit()!;
  const value = inline.draft.stage !== undefined ? inline.draft.stage : saved.stage;
  return (
    <>
      <span data-testid="dirty">{String(inline.dirty)}</span>
      <span data-testid="holds">{String(inline.holdsDraft)}</span>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
      <div data-inline-input="stage">
        <InlineFieldInput open field={field} value={value} onChange={(v) => inline.setField('stage', v)} />
      </div>
    </>
  );
}

const mount = () =>
  render(
    <InlineEditProvider canEdit mode="open" baseline={saved}>
      <Card />
    </InlineEditProvider>,
  );

describe('open card with a stale select value', () => {
  it('stays clean on load: not dirty, no draft key', () => {
    mount();
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    expect(screen.getByTestId('holds').textContent).toBe('false');
    expect(screen.getByTestId('draft').textContent).toBe('{}');
  });

  it('becomes dirty only when the user picks a value', async () => {
    mount();
    const trigger = screen.getByRole('combobox');
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'Won' }));
    expect(screen.getByTestId('draft').textContent).toBe('{"stage":"won"}');
    expect(screen.getByTestId('dirty').textContent).toBe('true');
  });

  it('a keyboard pick (focus, key, Enter on the option) also propagates', async () => {
    mount();
    const trigger = screen.getByRole('combobox');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const option = await screen.findByRole('option', { name: 'New' });
    fireEvent.keyDown(option, { key: 'Enter' });
    fireEvent.click(option);
    expect(screen.getByTestId('dirty').textContent).toBe('true');
  });
});
