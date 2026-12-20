/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0170 D3 end to end (AC-E6, Q3): the real `page:header`, the real sticky
 * bar and the real `record:details` on one open session. Save sits in the header
 * and runs the one save; the bar stands down while the header's Save is in view,
 * returns when it scrolls away, and a refused save reads under the header.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { ActionProvider, InlineEditProvider, RecordContextProvider } from '@object-ui/react';
import { installRecordSecurityExplainDouble } from '@object-ui/test-support';
import '@object-ui/components';
import { RecordDetailsRenderer } from '../renderers/record-details';
import { InlineEditSaveBar } from '../InlineEditSaveBar';
import { FC_DEAL, fcCustomerSchema, fcDealRecord, fcDealSchema, fcPersonSchema } from './fixtures/fcFixtureApp';

const schemas: Record<string, unknown> = {
  fc_fixture_customer: fcCustomerSchema,
  fc_fixture_person: fcPersonSchema,
  [FC_DEAL]: fcDealSchema,
};
const record = { ...fcDealRecord, updated_at: 'v1' };

let notify: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
class FakeObserver {
  constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { notify = cb; }
  observe() {}
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  installRecordSecurityExplainDouble(vi);
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

async function mount(opts: { header: boolean; update: ReturnType<typeof vi.fn> }) {
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
    findOne: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [] })),
    update: opts.update,
  };
  const Header = ComponentRegistry.get('page:header')!;
  const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
  await act(async () => {
    render(
      <I18nProvider instance={instance}>
        <ActionProvider>
          <InlineEditProvider canEdit mode="open" baseline={record}>
            <RecordContextProvider
              objectName={FC_DEAL}
              recordId="D1"
              data={record}
              objectSchema={fcDealSchema as never}
              dataSource={dataSource as never}
              headerSystemActions={[]}
            >
              {/* eslint-disable-next-line react-hooks/static-components -- registered component, stable */}
              {opts.header && <Header schema={{ type: 'page:header', title: 'Deal' }} />}
              <RecordDetailsRenderer schema={{ sections: [{ name: 's', label: 'S', fields: ['amount', 'lost_reason'] }], emptyFields: 'show' } as never} />
              <InlineEditSaveBar dataSource={dataSource} objectName={FC_DEAL} recordId="D1" data={record} refresh={vi.fn()} />
            </RecordContextProvider>
          </InlineEditProvider>
        </ActionProvider>
      </I18nProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const typeAmount = async (value: string) => {
  const input = document.querySelector<HTMLInputElement>('[data-inline-input="amount"] input')!;
  await act(async () => { fireEvent.change(input, { target: { value } }); });
};
const sticky = () => document.querySelector('[data-inline-edit-face="sticky"]');
const headerFace = () => document.querySelector('[data-inline-edit-face="header"]');

describe('page:header carries the open card’s Save and Cancel (AC-E6)', () => {
  it('Save in the header writes the changed key once; the bar never draws', async () => {
    const update = vi.fn().mockResolvedValue({});
    await mount({ header: true, update });
    expect(headerFace()).toBeNull();
    await typeAmount('1500');
    expect(headerFace()).not.toBeNull();
    expect(sticky()).toBeNull();
    await act(async () => { fireEvent.click(headerFace()!.querySelector('button')!); });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][2]).toEqual({ amount: 1500 });
    await waitFor(() => expect(headerFace()).toBeNull());
  });

  it('Cancel in the header restores the card and stays editing', async () => {
    const update = vi.fn();
    await mount({ header: true, update });
    await typeAmount('1500');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(update).not.toHaveBeenCalled();
    expect(headerFace()).toBeNull();
    expect(document.querySelector('[data-inline-input="amount"]')).not.toBeNull();
  });

  it('Q3 — the sticky bar returns while the header’s Save is off-screen', async () => {
    await mount({ header: true, update: vi.fn() });
    await typeAmount('1500');
    expect(sticky()).toBeNull();
    act(() => notify([{ isIntersecting: false }]));
    expect(sticky()).not.toBeNull();
    expect(headerFace()).not.toBeNull();
    act(() => notify([{ isIntersecting: true }]));
    expect(sticky()).toBeNull();
  });

  it('a page with no page:header gets the sticky bar', async () => {
    await mount({ header: false, update: vi.fn() });
    await typeAmount('1500');
    expect(sticky()).not.toBeNull();
    expect(headerFace()).toBeNull();
  });

  it('a refusal attributed to no drawn field renders under the header', async () => {
    const update = vi.fn().mockRejectedValue(
      Object.assign(new Error('Validation failed'), {
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: '_record', message: 'Deal needs a customer on this stage' }] },
      }),
    );
    await mount({ header: true, update });
    await typeAmount('1500');
    await act(async () => { fireEvent.click(headerFace()!.querySelector('button')!); });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Deal needs a customer on this stage/);
    expect(document.querySelector('header')!.nextElementSibling).toBe(alert);
  });
});
