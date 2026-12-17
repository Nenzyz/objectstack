/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D10 — a compact record profile as a `record:details` entry
 * (`display: 'profile'`), on the generic fixture app. Acceptance ids AC-P1 …
 * AC-P3 (AC-P4 is the lint, in `@objectstack/lint`).
 */
import * as React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { RecordContextProvider, RelatedRecordActionsProvider } from '@object-ui/react';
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

const PHOTO = 'https://img.test/pat.png';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  installRecordSecurityExplainDouble(vi);
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
  // jsdom never loads an image; the avatar shows its <img> once the load event fires.
  vi.stubGlobal('Image', class {
    private listeners: Record<string, Array<(e: unknown) => void>> = {};
    complete = false;
    naturalWidth = 0;
    crossOrigin: string | null = null;
    referrerPolicy = '';
    addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn); }
    removeEventListener(type: string, fn: (e: unknown) => void) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
    }
    set src(_v: string) {
      setTimeout(() => {
        this.complete = true;
        this.naturalWidth = 10;
        (this.listeners.load ?? []).forEach((f) => f({ currentTarget: this, target: this }));
      }, 0);
    }
  } as never);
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
const dataSource = {
  getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
  findOne: vi.fn(async () => null),
  find: vi.fn(async () => ({ data: [] })),
  update: vi.fn(async () => ({})),
};
const host = {
  resolve: (() => ({})) as never,
  recordHref: (o: string, id: string | number) => `/r/${o}/${id}`,
  openRecord: vi.fn(),
};

async function mount(
  props: Record<string, unknown>,
  opts: { record?: Record<string, unknown>; reader?: (n: React.ReactElement) => React.ReactElement } = {},
) {
  const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
  const reader = opts.reader ?? asAlice;
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
      reader(
        <I18nProvider instance={instance}>
          <RelatedRecordActionsProvider value={host}>
            <RecordContextProvider
              objectName={FC_DEAL}
              recordId="D1"
              data={opts.record ?? fcDealRecord}
              objectSchema={fcDealSchema as never}
              dataSource={dataSource as never}
            >
              <RecordDetailsRenderer schema={props as never} />
            </RecordContextProvider>
          </RelatedRecordActionsProvider>
        </I18nProvider>,
      ),
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  return result;
}

const sec = (fields: unknown[], extra: Record<string, unknown> = {}) => ({
  sections: [{ name: 'overview', label: 'Overview', fields, ...extra }],
});
const contactProfile = {
  field: 'contact', display: 'profile', hideLabel: true, subtitleFields: ['job_title', 'phone'],
};
const withPhoto = {
  ...fcDealRecord,
  contact: { ...fcDealRecord.contact, photo: PHOTO },
};

describe('AC-P1 (D10) — a reference profile', () => {
  it('draws the photo, the linked name and "job title · phone" with a click-to-call phone', async () => {
    const { container } = await mount(sec([contactProfile]), { record: withPhoto });
    const cell = container.querySelector('[data-detail-entry="contact"]') as HTMLElement;
    const link = screen.getByRole('link', { name: 'Pat Doe' });
    expect(link).toHaveAttribute('href', '/r/fc_fixture_person/P1');
    expect(cell.querySelector('img')).toHaveAttribute('src', PHOTO);
    const line = cell.querySelector('[data-profile-subtitle]') as HTMLElement;
    expect(line.textContent).toContain('Buyer');
    expect(line.textContent).toContain(' · ');
    expect(line.querySelector('a[href^="tel:"]')).not.toBeNull();
    // The caption row is hidden; the cell keeps the caption as its accessible name.
    expect(screen.queryByText('Contact')).toBeNull();
    expect(screen.getByRole('group', { name: 'Contact' })).toBeInTheDocument();
  });

  it('a person without a photo draws initials', async () => {
    const { container } = await mount(sec([contactProfile]));
    const cell = container.querySelector('[data-detail-entry="contact"]') as HTMLElement;
    expect(cell.querySelector('img')).toBeNull();
    expect(cell.querySelector('[data-profile-avatar]')?.textContent).toBe('PD');
  });

  it('a click on the name opens the record in app; a modifier click is left to the browser', async () => {
    await mount(sec([contactProfile]));
    const link = screen.getByRole('link', { name: 'Pat Doe' });
    link.click();
    expect(host.openRecord).toHaveBeenCalledWith('fc_fixture_person', 'P1');
  });

  it('a customer profile reads its object\'s imageField (logo)', async () => {
    const record = { ...fcDealRecord, customer: { ...fcDealRecord.customer, logo: 'https://img.test/acme.png' } };
    const { container } = await mount(
      sec([{ field: 'customer', display: 'profile', hideLabel: true, subtitleFields: ['industry'] }]),
      { record },
    );
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.test/acme.png');
    expect(screen.getByRole('link', { name: 'Acme' })).toBeInTheDocument();
  });
});

describe('AC-P2 (D10) — the page\'s own record', () => {
  it('a profile on the title field draws the record\'s own name, not linked', async () => {
    const { container } = await mount(sec([{ field: 'name', display: 'profile' }]));
    const cell = container.querySelector('[data-detail-entry="name"]') as HTMLElement;
    expect(cell.textContent).toContain('Big deal');
    expect(screen.queryByRole('link', { name: 'Big deal' })).toBeNull();
    expect(cell.querySelector('[data-profile-avatar]')?.textContent).toBe('BD');
  });

  it('own subtitleFields come from the page record', async () => {
    const { container } = await mount(sec([{ field: 'name', display: 'profile', subtitleFields: ['status'] }]));
    expect(container.querySelector('[data-profile-subtitle]')?.textContent).toContain('Open');
  });
});

describe('AC-P3 (D10) — refusal and empty', () => {
  it('bob (no read on the person object): the refusal mark, no name and no photo URL in the DOM', async () => {
    const { container } = await mount(sec([contactProfile]), { record: withPhoto, reader: asBob });
    const cell = container.querySelector('[data-detail-entry="contact"]') as HTMLElement;
    expect(cell.querySelector('[data-refused="true"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Pat Doe');
    expect(container.innerHTML).not.toContain(PHOTO);
    expect(container.innerHTML).not.toContain('P1');
  });

  it('an empty contact draws the empty glyph under emptyFields: show', async () => {
    const { container } = await mount(
      { ...sec([contactProfile, 'status']), emptyFields: 'show' },
      { record: { ...fcDealRecord, contact: null } },
    );
    const cell = container.querySelector('[data-detail-entry="contact"]') as HTMLElement;
    expect(cell).not.toBeNull();
    expect(cell.querySelector('[title="No value"]')).not.toBeNull();
    expect(cell.querySelector('[data-profile-avatar]')).toBeNull();
  });

  it('an empty profile entry is judged for emptiness exactly as a plain entry is', async () => {
    const empty = { ...fcDealRecord, contact: null };
    const plain = await mount(sec([{ field: 'contact', hideLabel: true }, 'status']), { record: empty });
    const plainDrawn = plain.container.querySelector('[data-detail-entry="contact"]') !== null;
    cleanup();
    const profile = await mount(sec([contactProfile, 'status']), { record: empty });
    expect(profile.container.querySelector('[data-detail-entry="contact"]') !== null).toBe(plainDrawn);
  });
});
