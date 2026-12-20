/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0170 on `record:details` of an `'open'` page, through the real renderer,
 * the shared session and the sticky bar: AC-E2 (inputs at rest), AC-E3 (the
 * `requiredWhen` refusal before any write), AC-E15 (the ADR-0168 D8 conditions
 * react to the draft exactly as in a session) and the Q5 ruling (a condition
 * that makes a field read-only drops its draft key; one that hides it keeps it).
 */
import * as React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { installRecordSecurityExplainDouble } from '@object-ui/test-support';
import { RecordDetailsRenderer } from '../record-details';
import { InlineEditSaveBar } from '../../InlineEditSaveBar';
import { FC_DEAL, fcCustomerSchema, fcDealRecord, fcDealSchema, fcPersonSchema } from '../../__tests__/fixtures/fcFixtureApp';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  installRecordSecurityExplainDouble(vi);
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const schemas: Record<string, unknown> = {
  fc_fixture_customer: fcCustomerSchema,
  fc_fixture_person: fcPersonSchema,
  [FC_DEAL]: fcDealSchema,
};

function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
      <span data-testid="holds">{String(inline.holdsDraft)}</span>
      <button onClick={() => inline.setField('status', 'lost')}>do-status-lost</button>
      <button onClick={() => inline.setField('status', 'won')}>do-status-won</button>
      <button onClick={() => inline.setField('status', 'open')}>do-status-open</button>
      <button onClick={() => inline.setField('amount', 5)}>do-amount</button>
      <button onClick={() => inline.setField('lost_reason', 'Too expensive')}>do-reason</button>
    </>
  );
}

async function mount(props: Record<string, unknown>, record: Record<string, unknown> = fcDealRecord, canEdit = true) {
  const update = vi.fn(async () => ({}));
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
    findOne: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [] })),
    update,
  };
  const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
  await act(async () => {
    render(
      <I18nProvider instance={instance}>
        <InlineEditProvider canEdit={canEdit} mode="open" baseline={record}>
          <RecordContextProvider
            objectName={FC_DEAL}
            recordId="D1"
            data={record}
            objectSchema={fcDealSchema as never}
            dataSource={dataSource as never}
          >
            <Harness />
            <RecordDetailsRenderer schema={props as never} />
            <InlineEditSaveBar dataSource={dataSource} objectName={FC_DEAL} recordId="D1" data={record} refresh={vi.fn()} />
          </RecordContextProvider>
        </InlineEditProvider>
      </I18nProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { update };
}

const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByText(name)); }); };
const draft = () => JSON.parse(screen.getByTestId('draft').textContent ?? '{}');
const props = { sections: [{ name: 's', label: 'S', fields: ['status', 'amount', 'lost_reason'] }], emptyFields: 'show' };

describe('AC-E2 — inputs at rest on an open page', () => {
  it('a writable field is an input with no double-click, and no Save or Cancel', async () => {
    await mount(props);
    expect(document.querySelector('[data-inline-input="amount"]')).not.toBeNull();
    expect(document.querySelector('[data-inline-input="lost_reason"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('a reader without write access sees read faces and never a Save', async () => {
    await mount(props, fcDealRecord, false);
    expect(document.querySelector('[data-inline-input]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('AC-E15 — the ADR-0168 D8 conditions react to the draft on an open page', () => {
  it('a section visibleWhen follows an inline draft of status', async () => {
    await mount({
      sections: [
        { name: 'overview', label: 'Overview', fields: ['status', 'amount'] },
        { name: 'loss', label: 'Loss details', fields: ['lost_reason'], hideEmpty: false, visibleWhen: "record.status == 'lost'" },
      ],
      emptyFields: 'show',
    });
    expect(screen.queryByText('Loss details')).toBeNull();
    await click('do-status-lost');
    expect(await screen.findByText('Loss details')).toBeInTheDocument();
  });

  it("the object's requiredWhen refuses the save before any write, naming the field (AC-E3)", async () => {
    const { update } = await mount(props);
    await click('do-status-lost');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(update).not.toHaveBeenCalled();
    expect(await screen.findByText(/Lost reason is required/)).toBeInTheDocument();
    await click('do-reason');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]).toEqual([FC_DEAL, 'D1', { status: 'lost', lost_reason: 'Too expensive' }, undefined]);
  });
});

describe('Q5 — a condition that bites a staged field', () => {
  it('drops the draft key of a field a readonlyWhen turns read-only', async () => {
    await mount(props);
    await click('do-amount');
    expect(draft()).toEqual({ amount: 5 });
    await click('do-status-won'); // `amount` is readonlyWhen status == 'won'
    await waitFor(() => expect(draft()).toEqual({ status: 'won' }));
    expect(document.querySelector('[data-inline-input="amount"]')).toBeNull();
  });

  it('keeps the draft key of a field a visibleWhen hides', async () => {
    await mount({
      sections: [
        { name: 'overview', label: 'Overview', fields: ['status'] },
        { name: 'loss', label: 'Loss details', fields: ['lost_reason'], hideEmpty: false, visibleWhen: "record.status == 'lost'" },
      ],
      emptyFields: 'show',
    });
    await click('do-status-lost');
    await click('do-reason');
    await click('do-status-open');
    await waitFor(() => expect(screen.queryByText('Loss details')).toBeNull());
    // the status is back to its saved value (no key); the hidden field's value is kept
    expect(draft()).toEqual({ lost_reason: 'Too expensive' });
  });
});
