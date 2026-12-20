/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0170 D8 and D9 on `record:details` of an `'open'` page, through the real
 * renderer and session: AC-E11 (a rich-text field stays a read face), AC-E12 (no
 * picker and no option read at load; focus mounts the picker; the link icon
 * navigates), the compact face by density, and AC-E13's Esc on a lazy control.
 */
import * as React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider, RelatedRecordActionsProvider, useInlineEdit } from '@object-ui/react';
import { installRecordSecurityExplainDouble } from '@object-ui/test-support';
import { RecordDetailsRenderer } from '../record-details';
import { InlineEditSaveBar } from '../../InlineEditSaveBar';
import { FC_DEAL, fcCustomerSchema, fcPersonSchema } from '../../__tests__/fixtures/fcFixtureApp';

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

// A wide card: ten lookups, five dates, a rich-text field and a plain amount.
const lookupNames = Array.from({ length: 10 }, (_, i) => `ref_${i}`);
const dateNames = Array.from({ length: 5 }, (_, i) => `when_${i}`);
const wideSchema = {
  name: FC_DEAL,
  label: 'Deal',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'currency', label: 'Amount', currency: 'USD' },
    notes_rich: { type: 'richtext', label: 'Notes (rich)' },
    ref_no: { type: 'text', label: 'Reference no.', readonly: true },
    ...Object.fromEntries(lookupNames.map((n) => [n, { type: 'lookup', label: n, reference: 'fc_fixture_customer' }])),
    ...Object.fromEntries(dateNames.map((n) => [n, { type: 'date', label: n }])),
  },
};
const wideRecord: Record<string, unknown> = {
  id: 'D1',
  name: 'Big deal',
  amount: 1200,
  notes_rich: '<p>Hello</p>',
  ref_no: 'R-100',
  updated_at: 'v1',
  ...Object.fromEntries(lookupNames.map((n) => [n, { id: 'C1', name: 'Acme' }])),
  ...Object.fromEntries(dateNames.map((n) => [n, '2026-03-04'])),
};
const schemas: Record<string, unknown> = {
  fc_fixture_customer: fcCustomerSchema,
  fc_fixture_person: fcPersonSchema,
  [FC_DEAL]: wideSchema,
};
const wideProps = {
  sections: [{ name: 's', label: 'S', fields: ['name', 'amount', 'notes_rich', 'ref_no', ...lookupNames, ...dateNames] }],
  emptyFields: 'show',
};

function Draft() {
  const inline = useInlineEdit()!;
  return <span data-testid="draft">{JSON.stringify(inline.draft)}</span>;
}

async function mount(props: Record<string, unknown> = wideProps, host?: { recordHref: (o: string, id: string | number) => string; openRecord: (o: string, id: string | number) => void }) {
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
    findOne: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [] })),
    update: vi.fn(async () => ({})),
  };
  const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
  const tree = (
    <InlineEditProvider canEdit mode="open" baseline={wideRecord}>
      <RecordContextProvider
        objectName={FC_DEAL}
        recordId="D1"
        data={wideRecord}
        objectSchema={wideSchema as never}
        dataSource={dataSource as never}
      >
        <Draft />
        <RecordDetailsRenderer schema={props as never} />
        <InlineEditSaveBar dataSource={dataSource} objectName={FC_DEAL} recordId="D1" data={wideRecord} refresh={vi.fn()} />
      </RecordContextProvider>
    </InlineEditProvider>
  );
  await act(async () => {
    render(
      <I18nProvider instance={instance}>
        {host ? <RelatedRecordActionsProvider value={host as never}>{tree}</RelatedRecordActionsProvider> : tree}
      </I18nProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { dataSource };
}

const triggers = () => document.querySelectorAll('[data-inline-lazy-trigger]');
const readsOf = (ds: Record<string, { mock: { calls: unknown[] } }>) =>
  ['find', 'findOne'].reduce((n, k) => n + ds[k].mock.calls.length, 0);

describe('AC-E12 — heavy pickers mount on focus', () => {
  it('a card of 10 lookups and 5 dates draws 15 light triggers and reads no options at load', async () => {
    const { dataSource } = await mount();
    expect(triggers()).toHaveLength(15);
    expect(readsOf(dataSource as never)).toBe(0);
    // no picker widget is mounted: no combobox trigger, no date input
    expect(document.querySelectorAll('[role="combobox"]')).toHaveLength(0);
    expect(document.querySelectorAll('input[type="date"], input[placeholder*="YYYY" i]')).toHaveLength(0);
  });

  it('a trigger shows the value as its read face would, without fetching', async () => {
    await mount();
    const lookup = document.querySelector('[data-inline-lazy-trigger="ref_0"]')!;
    expect(lookup.textContent).toBe('Acme');
    const date = document.querySelector('[data-inline-lazy-trigger="when_0"]')!;
    expect(date.textContent).toMatch(/Mar 4, 2026/);
  });

  it('focusing a lookup mounts its picker and only that one', async () => {
    const { dataSource } = await mount();
    const trigger = document.querySelector<HTMLElement>('[data-inline-lazy-trigger="ref_3"]')!;
    await act(async () => { trigger.focus(); });
    await waitFor(() => expect(document.querySelector('[data-inline-picker="ref_3"]')!.getAttribute('data-inline-picker-state')).toBe('mounted'));
    expect(document.querySelector('[data-inline-lazy-trigger="ref_3"]')).toBeNull();
    expect(triggers()).toHaveLength(14);
    await waitFor(() => expect((dataSource.getObjectSchema as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(0));
  });

  it('typing into a date trigger mounts the date picker', async () => {
    await mount();
    const trigger = document.querySelector<HTMLElement>('[data-inline-lazy-trigger="when_2"]')!;
    await act(async () => { fireEvent.keyDown(trigger, { key: 'ArrowDown' }); });
    await waitFor(() => expect(document.querySelector('[data-inline-picker="when_2"]')!.getAttribute('data-inline-picker-state')).toBe('mounted'));
  });
});

describe('AC-E12 — the open-record link on a reference', () => {
  const host = { recordHref: (o: string, id: string | number) => `/${o}/${id}`, openRecord: vi.fn() };

  it('draws a link beside each editable reference that navigates to the referenced record', async () => {
    await mount(wideProps, host);
    const link = document.querySelector<HTMLAnchorElement>('[data-inline-open-link="ref_0"]')!;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/fc_fixture_customer/C1');
    await act(async () => { fireEvent.click(link); });
    expect(host.openRecord).toHaveBeenCalledWith('fc_fixture_customer', 'C1');
    // the trigger still edits: clicking the link did not mount the picker
    expect(document.querySelector('[data-inline-lazy-trigger="ref_0"]')).not.toBeNull();
  });

  it('keeps the link once the picker is mounted', async () => {
    await mount(wideProps, host);
    await act(async () => { document.querySelector<HTMLElement>('[data-inline-lazy-trigger="ref_1"]')!.focus(); });
    await waitFor(() => expect(document.querySelector('[data-inline-lazy-trigger="ref_1"]')).toBeNull());
    expect(document.querySelector('[data-inline-open-link="ref_1"]')).not.toBeNull();
  });

  it('draws no link where the host cannot route to a record', async () => {
    await mount();
    expect(document.querySelector('[data-inline-open-link]')).toBeNull();
  });
});

describe('D9 — the compact face follows the card density', () => {
  it('a comfortable card draws the comfortable face', async () => {
    await mount();
    expect(document.querySelector('[data-inline-input="amount"] [data-inline-face]')!.getAttribute('data-inline-face')).toBe('comfortable');
  });

  it("a compact card draws the compact face on every input, lazy or not", async () => {
    await mount({ ...wideProps, density: 'compact' });
    const faces = Array.from(document.querySelectorAll('[data-inline-input] [data-inline-face]')).map((el) => el.getAttribute('data-inline-face'));
    expect(faces.length).toBeGreaterThan(15);
    expect(new Set(faces)).toEqual(new Set(['compact']));
  });
});

describe('AC-E11 — what stays out of v1', () => {
  it('a rich-text field is a read face on an open card', async () => {
    await mount();
    expect(document.querySelector('[data-inline-input="notes_rich"]')).toBeNull();
    expect(document.querySelector('[data-inline-input="amount"]')).not.toBeNull();
  });
});

describe('AC-E13 — Esc reverts only the focused field, also on a lazy control', () => {
  it('a lazy trigger holds no draft, so Esc there leaves a changed amount alone, and Esc on the amount reverts it', async () => {
    await mount();
    const amount = document.querySelector<HTMLInputElement>('[data-inline-input="amount"] input')!;
    await act(async () => { fireEvent.change(amount, { target: { value: '1500' } }); });
    await waitFor(() => expect(screen.getByTestId('draft').textContent).toMatch(/amount/));
    // the focused field is the (lazy) date trigger: it has no draft, so Esc leaves the amount alone
    const trigger = document.querySelector<HTMLElement>('[data-inline-lazy-trigger="when_0"]')!;
    await act(async () => { trigger.focus(); });
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.getByTestId('draft').textContent).toMatch(/amount/);
    // and Esc on the focused amount reverts it
    amount.focus();
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await waitFor(() => expect(screen.getByTestId('draft').textContent).toBe('{}'));
  });
});

describe('D9 — focus order inside the card', () => {
  it('a read-only face is not a tab stop on an open card; no positive tabindex anywhere', async () => {
    await mount();
    const row = document.querySelector('[data-detail-section-face] ')!;
    expect(row).not.toBeNull();
    const stops = Array.from(document.querySelectorAll<HTMLElement>('[tabindex]'));
    expect(stops.filter((el) => Number(el.getAttribute('tabindex')) > 0)).toHaveLength(0);
    // the read-only reference number's row and copy button take no Tab stop
    const copy = Array.from(document.querySelectorAll<HTMLElement>('button[aria-label]')).filter((b) => /copy/i.test(b.getAttribute('aria-label') ?? ''));
    expect(copy.length).toBeGreaterThan(0);
    for (const b of copy) expect(b.getAttribute('tabindex')).toBe('-1');
    expect(document.querySelector('[role="button"][tabindex="0"]')).toBeNull();
  });

  it('inputs and triggers follow the section order (DOM order is Tab order)', async () => {
    await mount();
    const order = Array.from(document.querySelectorAll('[data-inline-input]')).map((el) => el.getAttribute('data-inline-input'));
    expect(order).toEqual(['amount', ...lookupNames, ...dateNames]);
  });
});
