/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0170 on the record page host: `PageSchema.recordEdit` picks the session's
 * mode (D1), a phone viewport falls back to `'session'` (D7, AC-E10), the header
 * `sys_edit` button becomes a disabled-while-dirty `⋯` entry "Edit in form" on an
 * open page (D4, AC-E7), and the page's staged draft registers the unsaved-edits
 * leave guard in BOTH modes (D6, AC-E9).
 *
 *
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const authFetchSpy = vi.fn(async () =>
  new Response(JSON.stringify({ data: {} }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }),
);
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u_owner', name: 'Account Owner', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('../hooks/useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../utils/consoleServerAction', () => ({
  createConsoleServerActionHandler: () => vi.fn(async () => ({ success: true })),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  const Probe = () => {
    const inline = actual.useInlineEdit();
    const record = actual.useRecordContext();
    return (
      <div
        data-testid="inline-probe"
        data-mode={String(inline?.mode)}
        data-editing={String(inline?.editing)}
        data-dirty={String(inline?.dirty)}
        data-holds-draft={String(inline?.holdsDraft)}
        data-can-edit={String(inline?.canEdit)}
        data-header-actions={JSON.stringify(
          (record?.headerSystemActions ?? []).map((a: any) => ({
            name: a.name, label: a.label, component: a.component, disableDuringInlineEdit: a.disableDuringInlineEdit,
          })),
        )}
      >
        <button onClick={() => inline?.setField('name', 'Changed')}>stage-change</button>
        <button onClick={() => inline?.cancel()}>discard-change</button>
      </div>
    );
  };
  return { ...actual, SchemaRenderer: Probe };
});

import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits';

const OBJECT_NAME = 'account';
const RECORD_ID = 'acc_northwind';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Account',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
  },
];

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const recordPage = (extra: Record<string, unknown> = {}) => ({
  name: 'account_record',
  label: 'Account',
  type: 'record',
  object: OBJECT_NAME,
  isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
  ...extra,
});

function metadata(pages: unknown[]) {
  return {
    objects: OBJECTS,
    pages,
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Northwind' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

function renderRecordPage(pages: unknown[]) {
  return render(
    <MemoryRouter initialEntries={[`/app/crm/${OBJECT_NAME}/${RECORD_ID}`]}>
      <MetadataCtx.Provider value={metadata(pages)}>
        <RecordDetailView
          dataSource={makeDataSource()}
          objects={OBJECTS}
          onEdit={() => {}}
          objectNameOverride={OBJECT_NAME}
          recordIdOverride={RECORD_ID}
          embedded
        />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
}

const attr = (probe: HTMLElement, name: string) => probe.getAttribute(`data-${name}`);
const pageProbe = async () => {
  const probe = (await screen.findAllByTestId('inline-probe'))[0];
  await waitFor(() => expect(attr(probe, 'can-edit')).toBe('true'));
  return probe;
};
const headerActions = (probe: HTMLElement): Array<{ name: string; label: string; component?: string; disableDuringInlineEdit?: boolean }> =>
  JSON.parse(attr(probe, 'header-actions') ?? '[]');

const setWidth = (width: number) =>
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });

let confirmFn: ReturnType<typeof vi.fn>;

beforeEach(() => {
  cleanup();
  authFetchSpy.mockClear();
  setWidth(1280);
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { data: [] })));
  confirmFn = vi.fn(() => false);
  window.confirm = confirmFn as unknown as typeof window.confirm;
});

afterEach(() => {
  vi.unstubAllGlobals();
  setWidth(1280);
});

describe('D1/D7 — the page key picks the mode, a phone falls back', () => {
  it('a page without `recordEdit` is a session', async () => {
    renderRecordPage([recordPage()]);
    const probe = await pageProbe();
    expect(attr(probe, 'mode')).toBe('session');
    expect(attr(probe, 'editing')).toBe('false');
  });

  it('`recordEdit: open` is an open card: editing at rest, nothing held', async () => {
    renderRecordPage([recordPage({ recordEdit: 'open' })]);
    const probe = await pageProbe();
    expect(attr(probe, 'mode')).toBe('open');
    expect(attr(probe, 'editing')).toBe('true');
    expect(attr(probe, 'holds-draft')).toBe('false');
  });

  it('a slotted record page may be open too', async () => {
    renderRecordPage([recordPage({ kind: 'slotted', regions: undefined, slots: {}, recordEdit: 'open' })]);
    const probe = await pageProbe();
    expect(attr(probe, 'mode')).toBe('open');
  });

  it('a phone viewport (375 px) falls back to a session (AC-E10)', async () => {
    setWidth(375);
    renderRecordPage([recordPage({ recordEdit: 'open' })]);
    const probe = await pageProbe();
    expect(attr(probe, 'mode')).toBe('session');
    expect(attr(probe, 'editing')).toBe('false');
  });
});

describe('D4 — the header Edit button on an open page (AC-E7)', () => {
  it('a session page keeps the labelled `sys_edit` button', async () => {
    renderRecordPage([recordPage()]);
    const edit = headerActions(await pageProbe()).find((a) => a.name === 'sys_edit');
    expect(edit?.label).toBe('Edit');
    expect(edit?.component).toBeUndefined();
  });

  it('an open page offers "Edit in form" in the `⋯` menu, greyed while a draft is held', async () => {
    renderRecordPage([recordPage({ recordEdit: 'open' })]);
    const edits = headerActions(await pageProbe()).filter((a) => a.name === 'sys_edit');
    expect(edits).toHaveLength(1);
    expect(edits[0].label).toBe('Edit in form');
    expect(edits[0].component).toBe('action:menu');
    expect(edits[0].disableDuringInlineEdit).toBe(true);
  });
});

describe('D6 — a staged draft is guarded in both modes (AC-E9)', () => {
  for (const [name, extra] of [['session', {}], ['open', { recordEdit: 'open' }]] as const) {
    it(`${name}: a clean page leaves silently; a staged change asks first; Cancel clears it`, async () => {
      renderRecordPage([recordPage(extra)]);
      const probe = await pageProbe();
      const go = vi.fn();
      confirmUnsavedLeave(go);
      expect(go).toHaveBeenCalledTimes(1);
      expect(confirmFn).not.toHaveBeenCalled();

      await act(async () => { fireEvent.click(screen.getAllByText('stage-change')[0]); });
      await waitFor(() => expect(attr(probe, 'dirty')).toBe('true'));
      const stay = vi.fn();
      confirmUnsavedLeave(stay);
      expect(confirmFn).toHaveBeenCalledTimes(1);
      expect(stay).not.toHaveBeenCalled();

      await act(async () => { fireEvent.click(screen.getAllByText('discard-change')[0]); });
      await waitFor(() => expect(attr(probe, 'dirty')).toBe('false'));
      const after = vi.fn();
      confirmUnsavedLeave(after);
      expect(after).toHaveBeenCalledTimes(1);
      expect(confirmFn).toHaveBeenCalledTimes(1);
    });
  }
});
