/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';

/**
 * ADR-0170 D2 — editing and dirty are two facts; `open` is always editing.
 * Pins the provider contract: `mode`, `dirty`, `holdsDraft`, the baseline
 * diff, the open teardown, and the `session` mode that must stay as it was.
 */

const saved = { amount: 10, name: 'Acme', note: null, customer: 'c1' };

function Probe() {
  const inline = useInlineEdit();
  if (!inline) return <div data-testid="state">no-provider</div>;
  return (
    <div>
      <span data-testid="mode">{inline.mode}</span>
      <span data-testid="editing">{String(inline.editing)}</span>
      <span data-testid="dirty">{String(inline.dirty)}</span>
      <span data-testid="holds">{String(inline.holdsDraft)}</span>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
      <span data-testid="focus">{inline.autoFocusField ?? ''}</span>
      <button onClick={() => inline.enter('amount')}>enter</button>
      <button onClick={() => inline.setField('amount', 11)}>amount-11</button>
      <button onClick={() => inline.setField('amount', 10)}>amount-10</button>
      <button onClick={() => inline.setField('name', 'Beta')}>name-beta</button>
      <button onClick={() => inline.setField('note', '')}>note-empty</button>
      <button onClick={() => inline.setField('note', undefined)}>note-undef</button>
      <button onClick={() => inline.setField('customer', { id: 'c1', name: 'Expanded' })}>customer-expanded</button>
      <button onClick={() => inline.setField('customer', 'c2')}>customer-c2</button>
      <button onClick={() => inline.revertField('amount')}>revert-amount</button>
      <button onClick={() => inline.cancel()}>cancel</button>
      <button onClick={() => inline.reset()}>reset</button>
    </div>
  );
}

const text = (id: string) => screen.getByTestId(id).textContent;
const click = (label: string) => fireEvent.click(screen.getByText(label));

describe('InlineEditProvider — mode `session` is unchanged (AC-E5)', () => {
  it('is not editing until enter(); holdsDraft follows editing', () => {
    render(
      <InlineEditProvider canEdit baseline={saved}>
        <Probe />
      </InlineEditProvider>,
    );
    expect(text('mode')).toBe('session');
    expect([text('editing'), text('holds'), text('dirty')]).toEqual(['false', 'false', 'false']);
    click('enter');
    expect([text('editing'), text('holds'), text('dirty')]).toEqual(['true', 'true', 'false']);
    click('amount-11');
    expect(text('dirty')).toBe('true');
    click('cancel');
    expect([text('editing'), text('draft')]).toEqual(['false', '{}']);
  });

  it('without a baseline every draft key counts and nothing is dropped', () => {
    render(
      <InlineEditProvider canEdit>
        <Probe />
      </InlineEditProvider>,
    );
    click('enter');
    click('amount-10');
    expect(text('draft')).toBe('{"amount":10}');
    expect(text('dirty')).toBe('true');
  });
});

describe('InlineEditProvider — dirty is a normalised diff against the baseline (D2)', () => {
  const mount = () =>
    render(
      <InlineEditProvider canEdit baseline={saved}>
        <Probe />
      </InlineEditProvider>,
    );

  it('typing the saved value back drops the key and makes the card clean', () => {
    mount();
    click('enter');
    click('amount-11');
    expect(text('draft')).toBe('{"amount":11}');
    click('amount-10');
    expect(text('draft')).toBe('{}');
    expect(text('dirty')).toBe('false');
  });

  it('treats null, undefined and an empty string as equal', () => {
    mount();
    click('enter');
    click('note-empty');
    click('note-undef');
    expect(text('draft')).toBe('{}');
    expect(text('dirty')).toBe('false');
  });

  it('compares a reference by id whether the saved row holds the id or the expanded row', () => {
    mount();
    click('enter');
    click('customer-expanded');
    expect(text('dirty')).toBe('false');
    click('customer-c2');
    expect(text('dirty')).toBe('true');
  });

  it('an expanded saved row equals the staged id', () => {
    render(
      <InlineEditProvider canEdit baseline={{ customer: { id: 'c1', name: 'Expanded' } }}>
        <Probe />
      </InlineEditProvider>,
    );
    click('enter');
    click('customer-c2');
    expect(text('dirty')).toBe('true');
  });

  it('a draft key whose value differs from the saved one stays', () => {
    mount();
    click('enter');
    click('name-beta');
    expect(text('draft')).toBe('{"name":"Beta"}');
    expect(text('dirty')).toBe('true');
  });
});

describe('InlineEditProvider — mode `open` is always editing (D2)', () => {
  const mount = (props: Record<string, unknown> = {}) =>
    render(
      <InlineEditProvider canEdit mode="open" baseline={saved} {...props}>
        <Probe />
      </InlineEditProvider>,
    );

  it('is editing from mount with no draft held (AC-E2)', () => {
    mount();
    expect(text('mode')).toBe('open');
    expect([text('editing'), text('holds'), text('dirty')]).toEqual(['true', 'false', 'false']);
  });

  it('holds a draft only while dirty', () => {
    mount();
    click('amount-11');
    expect([text('editing'), text('holds')]).toEqual(['true', 'true']);
    click('amount-10');
    expect([text('editing'), text('holds')]).toEqual(['true', 'false']);
  });

  it('cancel() and reset() clear the draft and stay editing (AC-E4)', () => {
    mount();
    click('amount-11');
    click('cancel');
    expect([text('editing'), text('draft'), text('holds')]).toEqual(['true', '{}', 'false']);
    click('name-beta');
    click('reset');
    expect([text('editing'), text('draft')]).toEqual(['true', '{}']);
  });

  it('enter() only records the field to focus', () => {
    mount();
    click('enter');
    expect([text('editing'), text('holds'), text('focus')]).toEqual(['true', 'false', 'amount']);
  });

  it('is not editing when canEdit is false (a reader sees read faces)', () => {
    mount({ canEdit: false });
    expect([text('editing'), text('holds')]).toEqual(['false', 'false']);
  });

  it('revertField() removes one draft key and leaves the others (Q2)', () => {
    mount();
    click('amount-11');
    click('name-beta');
    click('revert-amount');
    expect(text('draft')).toBe('{"name":"Beta"}');
  });

  it('a lock arriving while dirty keeps the draft; inputs fall back to read faces (AC-E4)', () => {
    const { rerender } = mount();
    click('amount-11');
    rerender(
      <InlineEditProvider canEdit={false} mode="open" baseline={saved}>
        <Probe />
      </InlineEditProvider>,
    );
    expect(text('draft')).toBe('{"amount":11}');
    expect(text('dirty')).toBe('true');
    expect(text('holds')).toBe('true');
    expect(text('editing')).toBe('false');
  });
});

describe('InlineEditProvider — a viewport switch while dirty keeps the draft (D7)', () => {
  it('open → session keeps editing while a change is staged', () => {
    const { rerender } = render(
      <InlineEditProvider canEdit mode="open" baseline={saved}>
        <Probe />
      </InlineEditProvider>,
    );
    click('amount-11');
    rerender(
      <InlineEditProvider canEdit mode="session" baseline={saved}>
        <Probe />
      </InlineEditProvider>,
    );
    expect(text('draft')).toBe('{"amount":11}');
    expect([text('editing'), text('holds')]).toEqual(['true', 'true']);
  });
});

describe('InlineEditProvider — a create session holds a draft from mount (D3)', () => {
  it('creating is editing and holdsDraft in both modes', () => {
    render(
      <InlineEditProvider creating canEdit mode="open">
        <Probe />
      </InlineEditProvider>,
    );
    expect([text('editing'), text('holds')]).toEqual(['true', 'true']);
  });
});

describe('sameInlineValue — only references collapse to their id (N1)', () => {
  it('an object with an id and other data stays dirty when that data changes', async () => {
    const { sameInlineValue } = await import('@object-ui/react');
    expect(sameInlineValue({ id: 1, foo: 'a' }, { id: 1, foo: 'b' })).toBe(false);
    expect(sameInlineValue({ id: 1, foo: 'a' }, { id: 1, foo: 'a' })).toBe(true);
  });

  it('references still equal their id, expanded or not', async () => {
    const { sameInlineValue } = await import('@object-ui/react');
    expect(sameInlineValue({ id: 'c1', name: 'Acme' }, 'c1')).toBe(true);
    expect(sameInlineValue('c1', { id: 'c1', name: 'Acme', industry: 'x' })).toBe(true);
    expect(sameInlineValue({ id: 'c1', name: 'A' }, { id: 'c1', name: 'B' })).toBe(true);
    expect(sameInlineValue([{ id: 'c1', name: 'A' }], ['c1'])).toBe(true);
    expect(sameInlineValue({ id: 'c1' }, { id: 'c2' })).toBe(false);
  });
});
