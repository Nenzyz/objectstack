/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0159 D6 / FF-AC9 (FF1c): "Add to folder" on the record page.
 *
 * One record, from the record page: the header's `⋯` overflow offers "Add to
 * folder" when the reader has a static folder that takes members for this
 * object. It opens the same picker as the list's selection bar and POSTs
 * `members` with `[recordId]`. With no such folder (none, only dynamic, only
 * read-only) the entry is absent (FF-AC12).
 *
 * Harness: the `RecordDetailView.favoritesEntry-12427` mount, with a signed-in
 * reader and the folder doors as the page's `fetch`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Sales Rep' }, activeOrganization: null }),
  // The folder doors ride the page's own `fetch`.
  createAuthenticatedFetch: () => (input: unknown, init?: unknown) => (globalThis.fetch as any)(input, init),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';
import { toast } from 'sonner';
import { FavoritesProvider } from '../context/FavoritesProvider';

const OBJECT_NAME = 'crm_call';
const RECORD_ID = 'rec-call-1';
const RECORD_PATH = `/apps/crm/${OBJECT_NAME}/record/${RECORD_ID}`;

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Call',
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
  },
];

const METADATA = {
  objects: OBJECTS,
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as any;

const server = {
  folders: [] as Array<Record<string, any>>,
  already: 0,
  calls: [] as Array<{ url: string; method: string; body?: any }>,
};
const base = (over: Record<string, any>) => ({
  object_name: OBJECT_NAME, parent: null, kind: 'dynamic', declared: false, access: 'owner',
  actions: ['rename', 'move', 'delete', 'share', 'copy'], favorite: false, owner_id: 'u1', ...over,
});
const STATIC = base({ id: 'f_static', label: 'Picked', kind: 'static', actions: ['rename', 'members'] });
const DYNAMIC = base({ id: 'f_dyn', label: 'Paris', filter: { city: 'Paris' } });
const STATIC_RO = base({ id: 'f_ro', label: 'Team picks', kind: 'static', access: 'read', actions: ['copy'], owner_id: 'u2' });

async function mountRecordPage() {
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Intro call' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={METADATA}>
        <FavoritesProvider>
          <MemoryRouter initialEntries={[RECORD_PATH]}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={dataSource} objects={OBJECTS} onEdit={() => {}} />}
              />
            </Routes>
          </MemoryRouter>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await waitFor(() => expect(dataSource.findOne).toHaveBeenCalled());
  await waitFor(() => expect(document.querySelector('[role="toolbar"]')).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
}

const folderGets = () => server.calls.filter((c) => c.method === 'GET' && /list-folders\?/.test(c.url));

async function openOverflow(): Promise<string[]> {
  const trigger = screen.getByRole('button', { name: 'More actions' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
  // The folders are read when the overflow opens; the entry joins the open menu.
  await waitFor(() => expect(folderGets().length).toBeGreaterThan(0));
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  return screen.getAllByRole('menuitem').map((el) => (el.textContent ?? '').trim());
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  server.folders = [STATIC, DYNAMIC, STATIC_RO];
  server.already = 0;
  server.calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(init.body) : undefined;
      server.calls.push({ url, method, body });
      const json = (payload: unknown) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
      if (method === 'GET' && /\/api\/v1\/list-folders\?/.test(url)) return json({ success: true, data: { folders: server.folders } });
      if (/\/api\/v1\/list-folders\/[^/]+\/members$/.test(url)) {
        const n = (body?.record_ids ?? []).length;
        return json({ success: true, data: { added: n - server.already, already: server.already } });
      }
      return json({ data: [] });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('record page: Add to folder (FF-AC9, one record)', () => {
  it('reads no folders on mount, and exactly once when the overflow opens', async () => {
    await mountRecordPage();
    expect(folderGets()).toHaveLength(0);
    await openOverflow();
    expect(folderGets()).toHaveLength(1);
  });

  it('is in the overflow when the reader has an editable static folder, and POSTs [recordId] from the picker', async () => {
    await mountRecordPage();
    const items = await openOverflow();
    expect(items).toContain('Add to folder');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to folder' }));
    const picker = await screen.findByTestId('list-folder-member-picker');
    // Only the editable static folder: never a dynamic or a read-only one.
    expect(within(picker).getByTestId('list-folder-member-target-f_static')).toBeInTheDocument();
    expect(within(picker).queryByTestId('list-folder-member-target-f_dyn')).toBeNull();
    expect(within(picker).queryByTestId('list-folder-member-target-f_ro')).toBeNull();
    fireEvent.click(within(picker).getByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'POST' && /\/list-folders\/f_static\/members$/.test(c.url))).toHaveLength(1));
    expect(server.calls.find((c) => c.method === 'POST' && /\/members$/.test(c.url))!.body).toEqual({ record_ids: [RECORD_ID] });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(String(vi.mocked(toast.success).mock.calls.at(-1)![0])).toBe('Added 1 to "Picked"');
  });

  it('tells how many were already in the folder', async () => {
    server.already = 1;
    await mountRecordPage();
    await openOverflow();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to folder' }));
    fireEvent.click(await screen.findByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, opts] = vi.mocked(toast.success).mock.calls.at(-1)! as [string, { description?: string }?];
    expect(message).toBe('Added 0 to "Picked"');
    expect(opts?.description).toBe('1 already in the folder');
  });

  it('is absent when the reader has no editable static folder (FF-AC12)', async () => {
    server.folders = [DYNAMIC, STATIC_RO];
    await mountRecordPage();
    const items = await openOverflow();
    expect(items).not.toContain('Add to folder');
  });

  it('is absent when the server serves no folders', async () => {
    server.folders = [];
    await mountRecordPage();
    const items = await openOverflow();
    expect(items).not.toContain('Add to folder');
  });
});
