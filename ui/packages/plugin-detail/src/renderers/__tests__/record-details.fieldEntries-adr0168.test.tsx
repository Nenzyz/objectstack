/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D1, D1b, D2, D9 — `record:details` field entries, one-hop reference
 * paths, `emptyFields: 'show'` and the card face, on a generic fixture app
 * (`../../__tests__/fixtures/fcFixtureApp`). Acceptance ids AC-D1 … AC-D9.
 */
import * as React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { RecordContextProvider } from '@object-ui/react';
import { installRecordSecurityExplainDouble } from '@object-ui/test-support';
import { RecordDetailsRenderer } from '../record-details';
import {
  FC_DEAL,
  asAlice,
  asBob,
  fcCustomerSchema,
  fcDealRecord,
  fcDealSchema,
  fcPersonSchema,
} from '../../__tests__/fixtures/fcFixtureApp';

const DESKTOP_WIDTH = 1280;
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: DESKTOP_WIDTH });
  installRecordSecurityExplainDouble(vi);
  // The reference-path read of the target object's schema (ADR-0168 D1b).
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
/** A data source that answers object-schema reads, as the record page's does. */
const dataSource = {
  getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
  findOne: vi.fn(async () => null),
  find: vi.fn(async () => ({ data: [] })),
  update: vi.fn(async () => ({})),
};

type Reader = (node: React.ReactElement) => React.ReactElement;

async function mount(
  props: Record<string, unknown>,
  opts: { record?: Record<string, unknown>; reader?: Reader; language?: string } = {},
) {
  const record = opts.record ?? fcDealRecord;
  const instance = createI18n({ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false, resources: {} });
  const reader = opts.reader ?? asAlice;
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
    reader(
      <I18nProvider instance={instance}>
        <RecordContextProvider
          objectName={FC_DEAL}
          recordId="D1"
          data={record}
          objectSchema={fcDealSchema as never}
          dataSource={dataSource as never}
        >
          <RecordDetailsRenderer schema={props as never} />
        </RecordContextProvider>
      </I18nProvider>,
    ),
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return result;
}

const sec = (fields: unknown[], extra: Record<string, unknown> = {}) => ({
  sections: [{ name: 'overview', label: 'Overview', fields, ...extra }],
});

describe('AC-D1 (D1) — an entry captions its cell; bare names are unchanged', () => {
  it('draws the entry label in en and in uk, and keeps a bare name\'s own caption', async () => {
    const fields = ['status', { field: 'amount', label: { en: 'Deal size', uk: 'Розмір угоди' } }];
    await mount(sec(fields), { language: 'en' });
    expect(screen.getByText('Deal size')).toBeInTheDocument();
    expect(screen.queryByText('Amount')).toBeNull();
    expect(screen.getByText('Status')).toBeInTheDocument();
    cleanup();
    await mount(sec(fields), { language: 'uk' });
    expect(screen.getByText('Розмір угоди')).toBeInTheDocument();
    expect(screen.getByText('Status')).toBeInTheDocument();
  });

  it('the authored caption outranks a translation-bundle key for the same field, on this entry only', async () => {
    const instance = createI18n({
      defaultLanguage: 'en',
      detectBrowserLanguage: false,
      resources: { en: { app: { objects: { [FC_DEAL]: { fields: { amount: { label: 'Bundle amount' } } } } } } },
    });
    await act(async () => {
      render(
        <I18nProvider instance={instance}>
          <RecordContextProvider objectName={FC_DEAL} recordId="D1" data={fcDealRecord} objectSchema={fcDealSchema as never}>
            <RecordDetailsRenderer schema={sec([{ field: 'amount', label: 'Deal size' }, 'status']) as never} />
          </RecordContextProvider>
        </I18nProvider>,
      );
    });
    expect(screen.getByText('Deal size')).toBeInTheDocument();
    expect(screen.queryByText('Bundle amount')).toBeNull();
  });
});

describe('AC-D2 (D1) — colSpan and span', () => {
  const cell = (container: HTMLElement, field: string) =>
    container.querySelector<HTMLElement>(`[data-detail-entry="${field}"]`)!;

  it('colSpan 2 spans two columns of a 2-column section', async () => {
    const { container } = await mount(sec(['status', { field: 'amount', colSpan: 2 }, 'name'], { columns: 2 }));
    expect(cell(container, 'amount').className).toContain('md:col-span-2');
  });

  it('colSpan 4 in a 2-column section is clamped to the two columns', async () => {
    const { container } = await mount(sec(['status', { field: 'amount', colSpan: 4 }, 'name'], { columns: 2 }));
    const cls = cell(container, 'amount').className;
    expect(cls).toContain('md:col-span-2');
    expect(cls).not.toContain('lg:col-span-4');
    expect(cls).not.toContain('xl:col-span-4');
  });

  it("span 'full' spans every column (2 and 3)", async () => {
    const two = await mount(sec(['status', { field: 'amount', span: 'full' }, 'name'], { columns: 2 }));
    expect(cell(two.container, 'amount').className).toContain('md:col-span-2');
    cleanup();
    const three = await mount(sec(['status', { field: 'amount', span: 'full' }, 'name', 'created_at'], { columns: 3 }));
    expect(cell(three.container, 'amount').className).toContain('lg:col-span-3');
  });

  it('a bare name carries no entry marker', async () => {
    const { container } = await mount(sec(['status', 'amount']));
    expect(container.querySelector('[data-detail-entry]')).toBeNull();
  });
});

describe('AC-D3 (D1b) — one-hop reference paths', () => {
  it('draws the target field value, read-only, captioned with the target field\'s caption', async () => {
    const { container } = await mount(sec(['status', { field: 'customer.industry' }, 'customer.employees']));
    expect(await screen.findByText('Industry')).toBeInTheDocument();
    expect(screen.getByText('Software')).toBeInTheDocument();
    expect(screen.getByText('Employees')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
    // Read-only: no inline-edit affordance on a path cell.
    const cell = container.querySelector<HTMLElement>('[data-detail-entry="customer.industry"]')!;
    expect(within(cell).queryByRole('button', { name: /edit/i })).toBeNull();
  });

  it('an entry label overrides the target caption', async () => {
    await mount(sec(['status', { field: 'contact.job_title', label: 'Role' }]));
    expect(await screen.findByText('Role')).toBeInTheDocument();
    expect(screen.getByText('Buyer')).toBeInTheDocument();
    expect(screen.queryByText('Job title')).toBeNull();
  });

  it('bob (no read on person): the refusal mark, and no value reaches the DOM', async () => {
    const { container } = await mount(sec(['status', { field: 'contact.job_title' }, 'customer.industry']), { reader: asBob });
    const cell = container.querySelector<HTMLElement>('[data-detail-entry="contact.job_title"]')!;
    expect(await within(cell).findByText('No access')).toBeInTheDocument();
    expect(cell.querySelector('[data-refused]')).not.toBeNull();
    expect(container.textContent).not.toContain('Buyer');
    // The reference the reader may read still draws its value.
    expect(await screen.findByText('Software')).toBeInTheDocument();
    // …and the refused cell is not the empty-value glyph either.
    expect(within(cell).queryByTitle('No value')).toBeNull();
  });

  it('a reference that is set but arrived unexpanded never draws its id', async () => {
    const record = { ...fcDealRecord, contact: 'P1' };
    const { container } = await mount(sec(['status', { field: 'contact.job_title' }]), { record });
    const cell = container.querySelector<HTMLElement>('[data-detail-entry="contact.job_title"]')!;
    expect(await within(cell).findByText('No access')).toBeInTheDocument();
    expect(container.textContent).not.toContain('P1');
  });

  it('an empty reference draws the empty-value glyph under show, not the refusal mark', async () => {
    const record = { ...fcDealRecord, contact: null };
    const { container } = await mount({ ...sec(['status', { field: 'contact.job_title' }]), emptyFields: 'show' }, { record });
    const cell = container.querySelector<HTMLElement>('[data-detail-entry="contact.job_title"]')!;
    expect(cell).not.toBeNull();
    expect(cell.querySelector('[data-refused]')).toBeNull();
    expect(within(cell).getByTitle('No value')).toBeInTheDocument();
  });
});

describe("AC-D5 (D2) — emptyFields: 'show'", () => {
  const six = ['status', 'amount', 'lost_reason', 'notes', 'created_at', 'stage'];
  const record = { ...fcDealRecord, lost_reason: null, notes: null, created_at: null, stage: null };

  it('keeps every empty field in its cell, with no fold toggle, and ignores a stored "hide"', async () => {
    window.localStorage.setItem('record-page-preferences', JSON.stringify({ [FC_DEAL]: { showEmptyFields: false } }));
    const { container } = await mount({ ...sec(six, { columns: 2 }), emptyFields: 'show' }, { record });
    expect(screen.queryByText(/empty field/i)).toBeNull();
    // Six rows: the two filled ones and four empty glyph cells.
    expect(container.querySelectorAll('[title="No value"]').length).toBeGreaterThanOrEqual(4);
    for (const label of ['Amount', 'Status', 'Lost reason', 'Notes', 'Created', 'Stage']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('the default mode still folds the same section behind a toggle', async () => {
    await mount({ ...sec(six, { columns: 2 }) }, { record });
    expect(screen.getByText(/empty field/i)).toBeInTheDocument();
  });

  it('hideEmpty: true still hides an all-empty section under show', async () => {
    const allEmpty = { ...record };
    const { container } = await mount({ ...sec(['lost_reason', 'notes'], { hideEmpty: true }), emptyFields: 'show' }, { record: allEmpty });
    expect(container.querySelector('[title="No value"]')).toBeNull();
    expect(screen.queryByText('Overview')).toBeNull();
  });
});

describe('AC-D6 (D1) — hideLabel', () => {
  it('draws no caption row; the cell keeps the caption as its accessible name', async () => {
    await mount(sec(['status', { field: 'amount', hideLabel: true }]));
    expect(screen.queryByText('Amount')).toBeNull();
    expect(screen.getByRole('group', { name: 'Amount' })).toBeInTheDocument();
  });

  it('the authored label is the accessible name when both are written', async () => {
    await mount(sec(['status', { field: 'amount', label: 'Deal size', hideLabel: true }]));
    expect(screen.queryByText('Deal size')).toBeNull();
    expect(screen.getByRole('group', { name: 'Deal size' })).toBeInTheDocument();
  });
});

describe('AC-D7 (D1) — an entry is an explicit placement', () => {
  it('the title field placed as an entry is drawn; the bare name is still deduped', async () => {
    await mount(sec([{ field: 'name' }, 'status']));
    expect(screen.getByText('Big deal')).toBeInTheDocument();
    cleanup();
    await mount(sec(['name', 'status']));
    expect(screen.queryByText('Big deal')).toBeNull();
  });

  it('an entry named in the authored hideFields is not drawn', async () => {
    await mount({ ...sec([{ field: 'name' }, 'status']), hideFields: ['name'] });
    expect(screen.queryByText('Big deal')).toBeNull();
  });

  it('an entry survives the live highlights dedupe', async () => {
    await mount({ ...sec([{ field: 'status' }, 'amount']) });
    expect(screen.getByText('Open')).toBeInTheDocument();
  });
});

describe('AC-D8 (D9) — density', () => {
  it("'compact' draws the compact face; absent is today's face", async () => {
    const compact = await mount({ ...sec(['status', 'amount']), density: 'compact' });
    expect(compact.container.querySelector('[data-density="compact"]')).not.toBeNull();
    cleanup();
    const plain = await mount(sec(['status', 'amount']));
    expect(plain.container.querySelector('[data-density]')).toBeNull();
    expect(plain.container.innerHTML).toContain('pt-3 sm:pt-4 px-3 sm:px-6 pb-4 sm:pb-5');
  });
});

describe('AC-D9 (D9) — inline labels hold at the profile-rail sidebar width', () => {
  it('the inline row starts at a container width the narrowest rail reaches, not at 28rem', async () => {
    const { container } = await mount({ ...sec(['status', 'amount']), labelLayout: 'inline' });
    const html = container.innerHTML;
    expect(html).toContain('@[12rem]:grid-cols-');
    expect(html).not.toContain('@md:grid-cols-');
  });
});
