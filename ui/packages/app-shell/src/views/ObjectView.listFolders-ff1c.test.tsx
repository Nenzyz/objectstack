// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D6 / D11 (FF1c) — static folders in the console: FF-AC9, FF-AC10.
 *
 * The real `ObjectView` chain, as `ObjectView.listFolders-ff1b.test.tsx` mounts
 * it; the folder doors (`/api/v1/list-folders`) are the page's `fetch`.
 *
 * WHAT IS PINNED.
 *  - "New static folder": the panel header and a folder's menu create a folder
 *    of `kind: 'static'` (no filter), top level or under a parent, and the tree
 *    shows it.
 *  - "Add to folder": a selection offers it; the picker lists the static
 *    folders the reader may edit (never a dynamic or read-only one); choosing
 *    one POSTs `members` with the selected record ids and tells the reader.
 *  - "Include selected records" and "Remove from folder": offered only on a
 *    static folder the reader may edit; Remove POSTs `members/remove` and the
 *    list reads again.
 *  - A read-only grantee's folder and a dynamic folder offer neither; a
 *    refused door call is told, never counted as done.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

const grants = vi.hoisted(() => ({ isLoaded: false, denied: new Set<string>() }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    get isLoaded() { return grants.isLoaded; },
    hasCapabilities: () => true,
    can: (object: string, action: string) => !grants.denied.has(`${object}:${action}`),
    cannot: (object: string, action: string) => grants.denied.has(`${object}:${action}`),
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Sales Rep' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { toast } from 'sonner';

type Folder = Record<string, any>;

const server = {
  folders: [] as Folder[],
  /** The status the members doors answer. */
  memberStatus: 200,
  /** How many of the named records the add door reports as already there. */
  already: 0,
  calls: [] as Array<{ url: string; method: string; body?: any }>,
};

vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
  const url = String(input);
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? JSON.parse(init.body) : undefined;
  server.calls.push({ url, method, body });
  const json = (status: number, payload: unknown) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  if (method === 'GET' && /\/api\/v1\/list-folders\?/.test(url)) return json(200, { success: true, data: { folders: server.folders } });
  if (/\/api\/v1\/list-folders\/[^/]+\/members\/remove$/.test(url) || (method === 'DELETE' && /\/members\//.test(url))) {
    if (server.memberStatus !== 200) return json(server.memberStatus, { success: false, error: { code: 'PERMISSION_DENIED', message: 'Adding or removing the records of a folder takes edit access to it.' } });
    return json(200, { success: true, data: { removed: (body?.record_ids ?? []).length } });
  }
  if (/\/api\/v1\/list-folders\/[^/]+\/members$/.test(url)) {
    if (server.memberStatus !== 200) return json(server.memberStatus, { success: false, error: { code: 'PERMISSION_DENIED', message: 'Adding or removing the records of a folder takes edit access to it.' } });
    const n = (body?.record_ids ?? []).length;
    return json(200, { success: true, data: { added: n - server.already, already: server.already } });
  }
  if (/\/api\/v1\/personal-views\//.test(url)) return json(200, { success: true, data: { id: 'x' } });
  return json(200, { data: [] });
}));

const LEAD = {
  name: 'crm_lead',
  label: 'Lead',
  pluralLabel: 'Leads',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
    city: { type: 'text', label: 'City' },
  },
  listViews: { v1: { name: 'v1', label: 'View 1', type: 'grid', columns: ['name', 'status', 'city'] } },
};
const ROWS = [
  { id: 'lead_1', name: 'Ada', status: 'open', city: 'Paris' },
  { id: 'lead_2', name: 'Bob', status: 'open', city: 'Rome' },
  { id: 'lead_3', name: 'Cy', status: 'open', city: 'Oslo' },
];

const OWNER_ACTIONS = ['rename', 'refilter', 'move', 'delete', 'share', 'copy'];
const base = (over: Folder): Folder => ({
  object_name: 'crm_lead', parent: null, kind: 'dynamic', declared: false, access: 'owner',
  actions: OWNER_ACTIONS, favorite: false, owner_id: 'u1', ...over,
});
const MINE = base({ id: 'f_mine', label: 'Paris leads', filter: { city: 'Paris' } });
const STATIC = base({ id: 'f_static', label: 'Picked', kind: 'static', actions: ['rename', 'move', 'delete', 'share', 'copy', 'members'] });
const STATIC_EDIT = base({ id: 'f_edit', label: 'Shared pick', kind: 'static', access: 'edit', actions: ['copy', 'members'], owner_id: 'u2' });
const STATIC_RO = base({ id: 'f_ro', label: 'Team picks', kind: 'static', access: 'read', actions: ['copy'], owner_id: 'u2' });

function LocationProbe() {
  const loc = useLocation();
  return <span data-testid="loc" data-search={loc.search} />;
}

function mountLeads(entry: string) {
  const objects = [LEAD];
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const dataSource = {
    find: vi.fn(async (resource: string, _params?: unknown) => {
      if (resource === 'sys_personal_view') return { data: [], total: 0 };
      return { data: ROWS, total: ROWS.length };
    }),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
    create: vi.fn(async (_resource: string, data: Record<string, any>) => ({ id: 'f_new', ...data })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
  const view = render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Sales Rep' }}>
        <MemoryRouter initialEntries={[entry]}>
          <LocationProbe />
          <Routes>
            <Route path="/apps/:appName/:objectName/view/:viewId" element={<ObjectView dataSource={dataSource as never} objects={objects} onEdit={() => {}} />} />
            <Route path="/apps/:appName/:objectName" element={<ObjectView dataSource={dataSource as never} objects={objects} onEdit={() => {}} />} />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  return { ...view, dataSource };
}

const openPanel = async () => {
  const toggle = await screen.findByTestId('list-folders-toggle');
  if (screen.queryByTestId('list-folder-panel') === null) fireEvent.click(toggle);
  return screen.findByTestId('list-folder-panel');
};
const rowBoxes = () =>
  waitFor(() => {
    const found = Array.from(document.querySelectorAll('tbody [role="checkbox"]')) as HTMLElement[];
    expect(found.length).toBeGreaterThan(0);
    return found;
  }, { timeout: 5000 });
async function tickRows(n: number) {
  const boxes = await rowBoxes();
  for (const box of boxes.slice(0, n)) await act(async () => { fireEvent.click(box); });
}
const selectionBar = () => screen.findByTestId('folder-selection-bar', undefined, { timeout: 5000 });
const door = (method: string, re: RegExp) => server.calls.filter((c) => c.method === method && re.test(c.url));
const folderReads = (dataSource: ReturnType<typeof mountLeads>['dataSource']) =>
  dataSource.find.mock.calls.filter(([resource, params]) => resource === 'crm_lead' && (params as any)?.$top !== 0).length;

beforeEach(() => {
  grants.isLoaded = false;
  grants.denied.clear();
  localStorage.clear();
  server.folders = [MINE, STATIC, STATIC_EDIT, STATIC_RO];
  server.memberStatus = 200;
  server.already = 0;
  server.calls.length = 0;
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
});
afterEach(() => cleanup());

describe('FF-AC6 / FF-AC9 — New static folder', () => {
  it('the panel header creates a top-level folder of kind static, with no filter, and the tree shows it', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead');
    await openPanel();
    fireEvent.click(screen.getByTestId('list-folder-add-static'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'Hot picks' } });
    fireEvent.click(screen.getByRole('button', { name: /^(save|create|ok)$/i }));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalled());
    const [resource, data] = dataSource.create.mock.calls.at(-1)!;
    expect(resource).toBe('sys_list_folder');
    expect(data).toMatchObject({ object_name: 'crm_lead', label: 'Hot picks', kind: 'static' });
    expect(data).not.toHaveProperty('filter');
    expect(data).not.toHaveProperty('parent');
    await waitFor(() => expect(screen.getByTestId('list-folder-node-f_new')).toBeInTheDocument());
  });

  it('a folder\'s menu offers New static folder here, creating it under that folder', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead');
    await openPanel();
    fireEvent.click(screen.getByTestId('list-folder-menu-f_mine'));
    await screen.findByTestId('list-folder-menu');
    fireEvent.click(screen.getByTestId('list-folder-action-newStatic'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'Sub picks' } });
    fireEvent.click(screen.getByRole('button', { name: /^(save|create|ok)$/i }));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalled());
    expect(dataSource.create.mock.calls.at(-1)![1]).toMatchObject({ kind: 'static', parent: 'f_mine', label: 'Sub picks' });
  });

  it('is absent for a reader who cannot create folders', async () => {
    grants.isLoaded = true;
    grants.denied.add('sys_list_folder:create');
    mountLeads('/apps/crm/crm_lead');
    await openPanel();
    expect(screen.queryByTestId('list-folder-add-static')).toBeNull();
  });
});

describe('FF-AC9 — Add to folder (a selection)', () => {
  it('lists only the static folders the reader may edit, and POSTs the selected record ids', async () => {
    mountLeads('/apps/crm/crm_lead');
    await tickRows(2);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    const picker = await screen.findByTestId('list-folder-member-picker');
    expect(within(picker).getByTestId('list-folder-member-target-f_static')).toBeInTheDocument();
    expect(within(picker).getByTestId('list-folder-member-target-f_edit')).toBeInTheDocument();
    expect(within(picker).queryByTestId('list-folder-member-target-f_ro')).toBeNull();
    expect(within(picker).queryByTestId('list-folder-member-target-f_mine')).toBeNull();
    fireEvent.click(within(picker).getByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(door('POST', /\/list-folders\/f_static\/members$/)).toHaveLength(1));
    expect(door('POST', /\/list-folders\/f_static\/members$/)[0].body).toEqual({ record_ids: ['lead_1', 'lead_2'] });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(String(vi.mocked(toast.success).mock.calls.at(-1)![0])).toContain('Picked');
  });

  it('says how many were already in the folder (adding twice keeps one membership)', async () => {
    server.already = 2;
    mountLeads('/apps/crm/crm_lead');
    await tickRows(3);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    fireEvent.click(await screen.findByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, opts] = vi.mocked(toast.success).mock.calls.at(-1)! as [string, { description?: string }?];
    // 3 ticked, 2 already in: 1 added, and the description names the 2.
    expect(message).toBe('Added 1 to "Picked"');
    expect(opts?.description).toBe('2 already in the folder');
  });

  it('keeps the selection after an add (a multi-step add goes on to another folder)', async () => {
    mountLeads('/apps/crm/crm_lead');
    await tickRows(2);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    fireEvent.click(await screen.findByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByTestId('folder-selection-bar')).toBeInTheDocument();
  });

  it('is not offered when the reader has no static folder to add to', async () => {
    server.folders = [MINE, STATIC_RO];
    mountLeads('/apps/crm/crm_lead');
    await tickRows(1);
    // The bar may not draw at all; either way no Add to folder.
    await waitFor(() => expect(document.querySelectorAll('tbody [role="checkbox"][data-state="checked"], tbody [role="checkbox"][aria-checked="true"]').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('folder-selection-action-add-to-folder')).toBeNull();
  });

  it('a refused add is told with the server\'s words and never counted as done', async () => {
    server.memberStatus = 403;
    mountLeads('/apps/crm/crm_lead');
    await tickRows(1);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    fireEvent.click(await screen.findByTestId('list-folder-member-target-f_static'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('FF-AC9 — inside a static folder: Remove from folder (no Include: every row is a member)', () => {
  it('offers no Include inside a static folder (every listed row is already a member), but Remove and Add to folder', async () => {
    mountLeads('/apps/crm/crm_lead?folder=f_static');
    await tickRows(1);
    const bar = await selectionBar();
    expect(within(bar).queryByTestId('folder-selection-action-include')).toBeNull();
    expect(within(bar).getByTestId('folder-selection-action-remove')).toBeInTheDocument();
    expect(within(bar).getByTestId('folder-selection-action-add-to-folder')).toBeInTheDocument();
  });

  it('the picker never offers the folder that is open, only the other static folders', async () => {
    mountLeads('/apps/crm/crm_lead?folder=f_static');
    await tickRows(1);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    const picker = await screen.findByTestId('list-folder-member-picker');
    expect(within(picker).queryByTestId('list-folder-member-target-f_static')).toBeNull();
    expect(within(picker).getByTestId('list-folder-member-target-f_edit')).toBeInTheDocument();
  });

  it('Remove from folder POSTs members/remove and the list reads again', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead?folder=f_static');
    await tickRows(2);
    const bar = await selectionBar();
    const before = folderReads(dataSource);
    fireEvent.click(within(bar).getByTestId('folder-selection-action-remove'));
    await waitFor(() => expect(door('POST', /\/list-folders\/f_static\/members\/remove$/)).toHaveLength(1));
    expect(door('POST', /\/list-folders\/f_static\/members\/remove$/)[0].body).toEqual({ record_ids: ['lead_1', 'lead_2'] });
    await waitFor(() => expect(folderReads(dataSource)).toBeGreaterThan(before));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    // The removed rows are no longer in the list: the selection and its bar go with them.
    await waitFor(() => expect(screen.queryByTestId('folder-selection-bar')).toBeNull());
    expect(document.querySelectorAll('tbody [role="checkbox"][data-state="checked"], tbody [role="checkbox"][aria-checked="true"]')).toHaveLength(0);
  });

  it('a folder shared at edit level offers them too', async () => {
    mountLeads('/apps/crm/crm_lead?folder=f_edit');
    await tickRows(1);
    const bar = await selectionBar();
    expect(within(bar).getByTestId('folder-selection-action-remove')).toBeInTheDocument();
  });

  it('a read-only grantee\'s static folder offers no Remove, and is no Add to folder target', async () => {
    mountLeads('/apps/crm/crm_lead?folder=f_ro');
    await tickRows(1);
    const bar = await selectionBar();
    expect(within(bar).queryByTestId('folder-selection-action-include')).toBeNull();
    expect(within(bar).queryByTestId('folder-selection-action-remove')).toBeNull();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    const picker = await screen.findByTestId('list-folder-member-picker');
    expect(within(picker).queryByTestId('list-folder-member-target-f_ro')).toBeNull();
  });

  it('a dynamic folder offers no Remove, and is no target', async () => {
    mountLeads('/apps/crm/crm_lead?folder=f_mine');
    await tickRows(1);
    const bar = await selectionBar();
    expect(within(bar).queryByTestId('folder-selection-action-include')).toBeNull();
    expect(within(bar).queryByTestId('folder-selection-action-remove')).toBeNull();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-add-to-folder'));
    const picker = await screen.findByTestId('list-folder-member-picker');
    expect(within(picker).queryByTestId('list-folder-member-target-f_mine')).toBeNull();
  });

  it('a refused remove is told and the list is not claimed changed', async () => {
    server.memberStatus = 403;
    mountLeads('/apps/crm/crm_lead?folder=f_static');
    await tickRows(1);
    const bar = await selectionBar();
    fireEvent.click(within(bar).getByTestId('folder-selection-action-remove'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('FF-AC12 — a list without folders draws no selection bar of its own', () => {
  it('draws none when the server serves no folders', async () => {
    server.folders = [];
    mountLeads('/apps/crm/crm_lead');
    await tickRows(1);
    expect(screen.queryByTestId('folder-selection-bar')).toBeNull();
  });
});
