// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D11 (FF1b) — the folder tree in the console, FF-AC5, FF-AC6 (dynamic
 * folders), FF-AC7 and FF-AC12 (UI half).
 *
 * Everything here is the real chain: the real `ObjectView`, its real title
 * switcher, the real plugin `ObjectView` and `ListView`. The data source is a
 * recording double, and the folder doors (`/api/v1/list-folders`) are the
 * page's `fetch`.
 *
 * WHAT IS PINNED.
 *  - FF-AC5: an object with folders has a toolbar toggle; the panel holds All,
 *    Favourites, then the folders nested in label order; it searches and hides;
 *    selecting a folder writes `?folder=`, the list's reads carry it, a reload
 *    keeps it, and a folder id the reader cannot see falls back to All.
 *  - FF-AC6: the context menu offers an action only when the server listed it
 *    for the reader; New folder, Rename, Edit filter, Move to, Copy, Delete go
 *    through the doors the server offers (data API for writes it grants, the
 *    own-row delete door for Delete, the copy door for Copy).
 *  - A folder whose filter the flat builder cannot hold is read-only with a
 *    summary: "Edit filter" is disabled and nothing flattens it (ADR D8, Q3).
 *  - FF-AC1 UI half: Save as folder in the Filter panel; FF-AC1 cut 1: Share
 *    my view from a personal view snapshots it into a dynamic folder.
 *  - FF-AC7: starring goes through the favourite door; the Favourites group
 *    follows.
 *  - FF-AC12: an object the server serves no folders for draws no toggle, no
 *    panel, no `folder` parameter; a refused or absent door is no error.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, within, fireEvent } from '@testing-library/react';
import {
  MemoryRouter,
  Routes,
  Route,
  useLocation,
} from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

/**
 * The reader's grants. Unloaded (every action allowed) unless a case loads
 * them; `denied` lists the `object:action` pairs a loaded set refuses.
 */
const grants = vi.hoisted(() => ({ isLoaded: false, denied: new Set<string>() }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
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
  // A plain member: nothing here is an administrator's.
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

// objectstack#30073 — a refused save is told through the toast.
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

/** The server's answer to the list door, and what the doors were asked. */
const server = {
  folders: [] as Folder[],
  listStatus: 200,
  calls: [] as Array<{ url: string; method: string; body?: any }>,
};

vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
  const url = String(input);
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? JSON.parse(init.body) : undefined;
  server.calls.push({ url, method, body });
  const json = (status: number, payload: unknown) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  if (method === 'GET' && /\/api\/v1\/list-folders\?/.test(url)) {
    if (server.listStatus !== 200) return json(server.listStatus, { success: false, error: { code: 'NOT_IMPLEMENTED', message: 'no folders here' } });
    return json(200, { success: true, data: { folders: server.folders } });
  }
  if (/\/api\/v1\/list-folders\//.test(url)) return json(200, { success: true, data: { id: 'x', deleted: true, starred: body?.starred } });
  if (/\/api\/v1\/personal-views\//.test(url)) return json(200, { success: true, data: { id: 'x', deleted: true } });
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
    lead_count: { type: 'summary', label: 'Lead count' },
  },
  listViews: {
    v1: { name: 'v1', label: 'View 1', type: 'grid', columns: ['name', 'status', 'city'] },
  },
};
const ROWS = [{ id: 'lead_1', name: 'Ada', status: 'open', city: 'Paris' }];

const OWNER_ACTIONS = ['rename', 'refilter', 'move', 'delete', 'share', 'copy'];
const base = (over: Folder): Folder => ({
  object_name: 'crm_lead', parent: null, kind: 'dynamic', declared: false, access: 'owner',
  actions: OWNER_ACTIONS, favorite: false, owner_id: 'u1', ...over,
});
const MINE = base({ id: 'f_mine', label: 'Paris leads', filter: { city: 'Paris' } });
const CHILD = base({ id: 'f_child', label: 'Open in Paris', parent: 'f_mine', filter: { $and: [{ city: 'Paris' }, { status: 'open' }] } });
const DECLARED = base({
  id: 'pkg:crm:crm_lead:by_status', label: 'By status', declared: true, access: 'read', actions: ['copy'],
  favorite: true, owner_id: undefined, filter: { status: 'open' },
});
const NESTED = base({
  id: 'f_nested', label: 'Complex', filter: { $and: [{ city: 'Paris' }, { account: { type: 'a' } }] },
});
const SHARED = base({ id: 'f_shared', label: 'Team folder', access: 'read', actions: ['copy'], owner_id: 'u2', filter: { status: 'new' } });

const group = (...rules: Array<[string, string, unknown]>) =>
  encodeURIComponent(JSON.stringify({
    logic: 'and',
    conditions: rules.map(([field, operator, value]) => ({ field, operator, value })),
  }));

function LocationProbe() {
  const loc = useLocation();
  return <span data-testid="loc" data-search={loc.search} data-path={loc.pathname} />;
}

const BODY = { type: 'grid', columns: ['name', 'city'], data: { provider: 'object', object: 'crm_lead' } };
const OWN_VIEW = { id: 'pv_mine', user_id: 'u1', object_name: 'crm_lead', label: 'Paris view', config: { ...BODY, filter: [{ field: 'city', operator: 'equals', value: 'Paris' }], sort: [{ field: 'name', order: 'asc' }] } };
const NESTED_VIEW = { id: 'pv_or', user_id: 'u1', object_name: 'crm_lead', label: 'Or view', config: { ...BODY, filter: [{ or: [{ field: 'city', operator: 'equals', value: 'Paris' }, { field: 'status', operator: 'equals', value: 'open' }] }, { field: 'name', operator: 'contains', value: 'a' }] } };

function mountLeads(entry: string, { personalRows = [] as unknown[] }: { personalRows?: unknown[] } = {}) {
  const objects = [LEAD];
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const stored = personalRows.map((r) => ({ ...(r as Record<string, any>) }));
  const dataSource = {
    find: vi.fn(async (resource: string, _params?: unknown) => {
      if (resource === 'sys_personal_view') return { data: stored, total: stored.length };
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

const listToolbar = () =>
  waitFor(() => expect(screen.getByTestId('toolbar-filter-trigger')).toBeInTheDocument(), { timeout: 5000 });
const leadReads = (dataSource: ReturnType<typeof mountLeads>['dataSource']) =>
  dataSource.find.mock.calls
    .filter(([resource, params]) => resource === 'crm_lead' && (params as any)?.$top !== 0)
    .map(([, params]) => params as any);
const loc = () => new URLSearchParams(screen.getByTestId('loc').getAttribute('data-search') ?? '');
const openPanel = async () => {
  const toggle = await screen.findByTestId('list-folders-toggle');
  if (screen.queryByTestId('list-folder-panel') === null) fireEvent.click(toggle);
  return screen.findByTestId('list-folder-panel');
};
const node = (id: string) => screen.getByTestId(`list-folder-node-${id}`);
const menuOf = async (id: string) => {
  fireEvent.click(screen.getByTestId(`list-folder-menu-${id}`));
  return screen.findByTestId('list-folder-menu');
};
const door = (method: string, re: RegExp) => server.calls.filter((c) => c.method === method && re.test(c.url));

beforeEach(() => {
  grants.isLoaded = false;
  grants.denied.clear();
  localStorage.clear();
  server.folders = [MINE, CHILD, DECLARED, SHARED];
  server.listStatus = 200;
  server.calls.length = 0;
  vi.mocked(toast.error).mockClear();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
});
afterEach(() => cleanup());

describe('FF-AC5 — the folder tree panel', () => {
  it('asks the list door for this object\'s tree and draws a toolbar toggle; the panel starts hidden', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    await screen.findByTestId('list-folders-toggle');
    expect(door('GET', /\/api\/v1\/list-folders\?object=crm_lead$/)).toHaveLength(1);
    expect(screen.queryByTestId('list-folder-panel')).toBeNull();
  });

  it('shows All, a Favourites group of the starred folders, then the folders nested in label order', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    const panel = await openPanel();
    expect(within(panel).getByTestId('list-folder-all')).toBeInTheDocument();
    const fav = within(panel).getByTestId('list-folder-favourites');
    expect(within(fav).getByText('By status')).toBeInTheDocument();
    expect(within(fav).queryByText('Paris leads')).toBeNull();
    const tree = within(panel).getByTestId('list-folder-tree');
    const ids = Array.from(tree.querySelectorAll('[data-testid^="list-folder-node-"]')).map((el) => el.getAttribute('data-testid')!.replace('list-folder-node-', ''));
    // By status, Paris leads (+ its child), Team folder — label order, the child under its parent.
    expect(ids).toEqual(['pkg:crm:crm_lead:by_status', 'f_mine', 'f_child', 'f_shared']);
    expect(node('f_child').getAttribute('data-depth')).toBe('1');
    expect(node('f_mine').getAttribute('data-depth')).toBe('0');
  });

  it('selecting a folder writes ?folder= and the list\'s reads carry it; All clears it', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    const panel = await openPanel();
    fireEvent.click(within(panel).getByTestId('list-folder-select-f_mine'));
    await waitFor(() => expect(loc().get('folder')).toBe('f_mine'));
    await waitFor(() => expect(leadReads(dataSource).at(-1).folder).toBe('f_mine'));
    expect(node('f_mine').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(within(panel).getByTestId('list-folder-all'));
    await waitFor(() => expect(loc().get('folder')).toBeNull());
    await waitFor(() => expect(leadReads(dataSource).at(-1).folder).toBeUndefined());
  });

  it('a reload on ?folder= keeps the selection, with the panel open', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1?folder=f_child');
    await openPanel();
    await waitFor(() => expect(node('f_child').getAttribute('aria-selected')).toBe('true'));
    await waitFor(() => expect(leadReads(dataSource).at(-1).folder).toBe('f_child'));
  });

  it('a folder id the reader cannot see falls back to All and sends no folder', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1?folder=f_gone');
    await screen.findByTestId('list-folders-toggle');
    await waitFor(() => expect(loc().get('folder')).toBeNull());
    await waitFor(() => expect(leadReads(dataSource).length).toBeGreaterThan(0));
    expect(leadReads(dataSource).every((q) => q.folder === undefined)).toBe(true);
  });

  it('searches the tree, keeping a match with the folders that lead to it', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    const panel = await openPanel();
    fireEvent.change(within(panel).getByTestId('list-folder-search'), { target: { value: 'open in' } });
    expect(screen.queryByTestId('list-folder-node-f_shared')).toBeNull();
    expect(node('f_mine')).toBeInTheDocument();
    expect(node('f_child')).toBeInTheDocument();
  });

  it('Hide closes the panel and the toggle opens it again', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    const panel = await openPanel();
    fireEvent.click(within(panel).getByTestId('list-folder-hide'));
    expect(screen.queryByTestId('list-folder-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('list-folders-toggle'));
    expect(await screen.findByTestId('list-folder-panel')).toBeInTheDocument();
  });
});

describe('FF-AC6 — the folder context menu (dynamic folders)', () => {
  it('offers only what the server listed for the reader', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    let menu = await menuOf('f_mine');
    for (const a of ['rename', 'refilter', 'move', 'copy', 'delete', 'share', 'new', 'favourite']) {
      expect(within(menu).getByTestId(`list-folder-action-${a}`)).toBeInTheDocument();
    }
    fireEvent.keyDown(menu, { key: 'Escape' });
    menu = await menuOf('f_shared');
    expect(within(menu).getByTestId('list-folder-action-copy')).toBeInTheDocument();
    expect(within(menu).getByTestId('list-folder-action-favourite')).toBeInTheDocument();
    for (const a of ['rename', 'refilter', 'move', 'delete', 'share']) {
      expect(within(menu).queryByTestId(`list-folder-action-${a}`)).toBeNull();
    }
  });

  it('Rename goes through the data API\'s update', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-rename'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    expect(within(dialog).getByTestId('personal-view-name-input')).toHaveValue('Paris leads');
    fireEvent.change(within(dialog).getByTestId('personal-view-name-input'), { target: { value: 'Paris only' } });
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_mine', { label: 'Paris only' }));
  });

  it('New folder here creates a dynamic folder under it from the filter on screen', async () => {
    const { dataSource } = mountLeads(`/apps/crm/crm_lead/view/v1?uf__filter=${group(['status', 'equals', 'open'])}`);
    await openPanel();
    const menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-new'));
    const dialog = await screen.findByTestId('list-folder-editor-dialog');
    fireEvent.change(within(dialog).getByTestId('list-folder-editor-name'), { target: { value: 'Open here' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-editor-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder', {
      object_name: 'crm_lead', label: 'Open here', kind: 'dynamic', parent: 'f_mine', filter: { status: 'open' },
    });
    await waitFor(() => expect(door('GET', /list-folders\?object=crm_lead/).length).toBeGreaterThan(1));
  });

  it('Add (panel header) creates a top-level dynamic folder', async () => {
    const { dataSource } = mountLeads(`/apps/crm/crm_lead/view/v1?uf__filter=${group(['city', 'equals', 'Rome'])}`);
    const panel = await openPanel();
    fireEvent.click(within(panel).getByTestId('list-folder-add'));
    const dialog = await screen.findByTestId('list-folder-editor-dialog');
    fireEvent.change(within(dialog).getByTestId('list-folder-editor-name'), { target: { value: 'Rome' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-editor-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder', {
      object_name: 'crm_lead', label: 'Rome', kind: 'dynamic', filter: { city: 'Rome' },
    }));
  });

  it('Edit filter opens the folder\'s own conditions and writes the condition back', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-refilter'));
    const dialog = await screen.findByTestId('list-folder-editor-dialog');
    expect(within(dialog).queryByTestId('list-folder-editor-name')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('list-folder-editor-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_mine', { filter: { city: 'Paris' } }));
  });

  it('Move to re-parents through the data API, and never offers the folder or its own subtree', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-move'));
    const dialog = await screen.findByTestId('list-folder-move-dialog');
    const select = within(dialog).getByTestId('list-folder-move-parent') as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).not.toContain('f_mine');
    expect(values).not.toContain('f_child');
    expect(values).toContain('');
    // A folder shared read-only is no parent (the server would refuse it); a declared one is (N4).
    expect(values).not.toContain('f_shared');
    expect(values).toContain('pkg:crm:crm_lead:by_status');
    fireEvent.change(select, { target: { value: 'pkg:crm:crm_lead:by_status' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-move-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_mine', { parent: 'pkg:crm:crm_lead:by_status' }));
  });

  it('Copy goes through the copy door and Delete through the owner\'s delete door, never the data API\'s', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    let menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-copy'));
    await waitFor(() => expect(door('POST', /\/api\/v1\/list-folders\/f_mine\/copy$/)).toHaveLength(1));

    menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-delete'));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(door('DELETE', /\/api\/v1\/list-folders\/f_mine$/)).toHaveLength(1));
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('deleting the folder that is selected returns the list to All', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1?folder=f_mine');
    await openPanel();
    const menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-delete'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(loc().get('folder')).toBeNull());
  });

  it('a refused delete names the blocking folder in a toast and keeps the folder', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
      const url = String(input);
      if ((init?.method ?? 'GET').toUpperCase() === 'DELETE') {
        return new Response(JSON.stringify({ success: false, error: { code: 'PERMISSION_DENIED', message: "Cannot delete 'Open in Paris': it belongs to another user." } }), { status: 403, headers: { 'content-type': 'application/json' } });
      }
      return (original as typeof fetch)(url, init as RequestInit);
    }));
    try {
      mountLeads('/apps/crm/crm_lead/view/v1');
      await openPanel();
      const menu = await menuOf('f_mine');
      fireEvent.click(within(menu).getByTestId('list-folder-action-delete'));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(JSON.stringify(vi.mocked(toast.error).mock.calls)).toContain('Open in Paris');
      expect(node('f_mine')).toBeInTheDocument();
    } finally {
      vi.stubGlobal('fetch', original);
    }
  });
});

describe('ADR-0159 Q3 / D8 — a filter the builder cannot hold is read-only, never flattened', () => {
  it('shows a summary, disables Edit filter, and writes nothing', async () => {
    server.folders = [NESTED];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    expect(screen.getByTestId('list-folder-readonly-f_nested')).toBeInTheDocument();
    const menu = await menuOf('f_nested');
    const edit = within(menu).getByTestId('list-folder-action-refilter');
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(edit);
    expect(screen.queryByTestId('list-folder-editor-dialog')).toBeNull();
    expect(dataSource.update).not.toHaveBeenCalled();
    // Rename still works and sends the label alone: the filter is never rewritten.
    fireEvent.click(within(menu).getByTestId('list-folder-action-rename'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    fireEvent.change(within(dialog).getByTestId('personal-view-name-input'), { target: { value: 'Renamed' } });
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_nested', { label: 'Renamed' }));
  });
});

describe('FF1d / FF-AC11 — a nested folder filter opens in the builder and is written back unchanged', () => {
  const STORED = {
    $and: [{ $and: [{ city: 'Paris' }, { $or: [{ status: 'open' }, { status: 'new' }] }] }, { $not: { lead_count: { $gt: 3 } } }],
  };
  const NEST = base({ id: 'f_deep', label: 'Deep', filter: STORED });

  it('Edit filter is enabled, shows the groups, and saving untouched writes the same condition', async () => {
    server.folders = [NEST];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    expect(screen.queryByTestId('list-folder-readonly-f_deep')).toBeNull();
    const menu = await menuOf('f_deep');
    const edit = within(menu).getByTestId('list-folder-action-refilter');
    expect(edit.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(edit);
    const dialog = await screen.findByTestId('list-folder-editor-dialog');
    expect(within(dialog).getAllByTestId(/^filter-group-(?!not|remove)/).length).toBe(3);
    fireEvent.click(within(dialog).getByTestId('list-folder-editor-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_deep', { filter: STORED }));
  });

  it('a NOT toggled on a group is written to that group only', async () => {
    server.folders = [NEST];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    fireEvent.click(within(await menuOf('f_deep')).getByTestId('list-folder-action-refilter'));
    const dialog = await screen.findByTestId('list-folder-editor-dialog');
    const nots = within(dialog).getAllByTestId(/^filter-group-not-/);
    // The any-of group is the second card in document order: [and, or, not-group].
    fireEvent.click(nots[1]!);
    fireEvent.click(within(dialog).getByTestId('list-folder-editor-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder', 'f_deep', {
      filter: { $and: [{ $and: [{ city: 'Paris' }, { $not: { $or: [{ status: 'open' }, { status: 'new' }] } }] }, { $not: { lead_count: { $gt: 3 } } }] },
    }));
  });
});

describe('FF-AC7 — favourites', () => {
  it('Star goes through the favourite door; Unstar likewise', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    let menu = await menuOf('f_mine');
    fireEvent.click(within(menu).getByTestId('list-folder-action-favourite'));
    await waitFor(() => expect(door('POST', /\/list-folders\/f_mine\/favorite$/)).toHaveLength(1));
    expect(door('POST', /\/list-folders\/f_mine\/favorite$/)[0].body).toEqual({ starred: true });

    menu = await menuOf('pkg:crm:crm_lead:by_status');
    fireEvent.click(within(menu).getByTestId('list-folder-action-favourite'));
    await waitFor(() => expect(door('POST', /by_status\/favorite$/)).toHaveLength(1));
    expect(door('POST', /by_status\/favorite$/)[0].body).toEqual({ starred: false });
  });

  it('a declared folder\'s Hide and Rename are the administrator\'s: an override row through the data API', async () => {
    server.folders = [{ ...DECLARED, actions: ['copy', 'hide', 'rename'] }];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('pkg:crm:crm_lead:by_status');
    fireEvent.click(within(menu).getByTestId('list-folder-action-hide'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder_override', { folder: 'pkg:crm:crm_lead:by_status', hidden: true }));
  });
});

describe('ADR-0159 D5 / FF-AC8 — Rename on a declared folder', () => {
  it('an administrator\'s Rename writes label_override on the override row', async () => {
    server.folders = [{ ...DECLARED, actions: ['copy', 'rename', 'hide'] }];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('pkg:crm:crm_lead:by_status');
    fireEvent.click(within(menu).getByTestId('list-folder-action-rename'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    expect(within(dialog).getByText('Folder name')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByTestId('personal-view-name-input'), { target: { value: 'Pipeline' } });
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder_override', { folder: 'pkg:crm:crm_lead:by_status', label_override: 'Pipeline' }));
    expect(dataSource.update).not.toHaveBeenCalledWith('sys_list_folder', expect.anything(), expect.anything());
  });

  it('is absent for a reader the server lists no rename for', async () => {
    server.folders = [{ ...DECLARED, actions: ['copy'] }];
    mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('pkg:crm:crm_lead:by_status');
    expect(within(menu).queryByTestId('list-folder-action-rename')).toBeNull();
    expect(within(menu).queryByTestId('list-folder-action-hide')).toBeNull();
  });
});

describe('N4 — parents the server would refuse are not offered', () => {
  it('"New folder here" is absent on a folder shared read-only', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await openPanel();
    const menu = await menuOf('f_shared');
    expect(within(menu).queryByTestId('list-folder-action-new')).toBeNull();
  });
});

describe('FF-AC1 UI half — Save as folder in the Filter panel', () => {
  it('stores the panel\'s conditions as a dynamic folder, opens the tree on it', async () => {
    const { dataSource } = mountLeads(`/apps/crm/crm_lead/view/v1?uf__filter=${group(['city', 'equals', 'Paris'])}`);
    await listToolbar();
    fireEvent.click(screen.getByTestId('toolbar-filter-trigger'));
    fireEvent.click(await screen.findByTestId('filter-save-as-folder'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    fireEvent.change(within(dialog).getByTestId('personal-view-name-input'), { target: { value: '  Hot Paris  ' } });
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder', {
      object_name: 'crm_lead', label: 'Hot Paris', kind: 'dynamic', filter: { city: 'Paris' },
    }));
    await screen.findByTestId('list-folder-panel');
    await waitFor(() => expect(loc().get('folder')).toBe('f_new'));
  });

  it('is not offered with no conditions on the panel, nor where the folder door is absent', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    fireEvent.click(screen.getByTestId('toolbar-filter-trigger'));
    await screen.findByText('Filter Records');
    expect(screen.queryByTestId('filter-save-as-folder')).toBeNull();
    cleanup();

    server.listStatus = 501;
    mountLeads(`/apps/crm/crm_lead/view/v1?uf__filter=${group(['city', 'equals', 'Paris'])}`);
    await listToolbar();
    fireEvent.click(screen.getByTestId('toolbar-filter-trigger'));
    await screen.findByText('Filter Records');
    expect(screen.queryByTestId('filter-save-as-folder')).toBeNull();
  });
});

describe('Share my view — a personal view snapshotted into a dynamic folder', () => {
  const row = (id: string) => within(screen.getByTestId('list-view-switcher-mine')).getByTestId(`view-switcher-row-${id}`);
  const openMine = async () => {
    fireEvent.click(screen.getByTestId('list-view-switcher'));
    await waitFor(() => expect(screen.getByTestId('list-view-switcher-mine')).toBeInTheDocument());
  };

  it('copies the view\'s filter and columns into a folder named by the reader', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1', { personalRows: [OWN_VIEW] });
    await listToolbar();
    await openMine();
    fireEvent.click(within(row('pv_mine')).getByTestId('view-switcher-share'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    expect(within(dialog).getByTestId('personal-view-name-input')).toHaveValue('Paris view');
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    const [resource, rowBody] = dataSource.create.mock.calls[0] as [string, any];
    expect(resource).toBe('sys_list_folder');
    expect(rowBody).toMatchObject({ object_name: 'crm_lead', label: 'Paris view', kind: 'dynamic', filter: { city: 'Paris' } });
    expect(rowBody.view_config).toMatchObject({ columns: ['name', 'city'], sort: [{ field: 'name', order: 'asc' }] });
    // The personal view itself is untouched (a copy, not a live link).
    expect(dataSource.update).not.toHaveBeenCalled();
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('a view whose filter has an any-of group still lowers (the condition holds groups); nothing is invented', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1', { personalRows: [NESTED_VIEW] });
    await listToolbar();
    await openMine();
    fireEvent.click(within(row('pv_or')).getByTestId('view-switcher-share'));
    fireEvent.click(within(await screen.findByTestId('personal-view-name-dialog')).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    const rowBody = (dataSource.create.mock.calls[0] as [string, any])[1];
    expect(rowBody.filter).toEqual({ $and: [{ $or: [{ city: 'Paris' }, { status: 'open' }] }, { name: { $contains: 'a' } }] });
  });

  it('is not offered to a reader who cannot create folders', async () => {
    grants.isLoaded = true;
    grants.denied.add('sys_list_folder:create');
    mountLeads('/apps/crm/crm_lead/view/v1', { personalRows: [OWN_VIEW] });
    await listToolbar();
    await openMine();
    expect(within(row('pv_mine')).queryByTestId('view-switcher-share')).toBeNull();
  });
});

describe('FF-AC12 — a list without folders renders unchanged', () => {
  it('draws no toggle, no panel, and sends no folder parameter, with an empty tree', async () => {
    server.folders = [];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    await waitFor(() => expect(door('GET', /list-folders\?object=crm_lead/).length).toBeGreaterThan(0));
    expect(screen.queryByTestId('list-folders-toggle')).toBeNull();
    expect(screen.queryByTestId('list-folder-panel')).toBeNull();
    expect(leadReads(dataSource).every((q) => !('folder' in q))).toBe(true);
  });

  it('a stray ?folder= on an object with no folders is dropped, not sent', async () => {
    server.folders = [];
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1?folder=f_old');
    await listToolbar();
    await waitFor(() => expect(loc().get('folder')).toBeNull());
    expect(leadReads(dataSource).every((q) => q.folder === undefined)).toBe(true);
  });

  it.each([501, 403, 404])('a door that answers %i is no error: no toggle, no toast, the list as before', async (status) => {
    server.listStatus = status;
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    await waitFor(() => expect(door('GET', /list-folders\?object=crm_lead/).length).toBeGreaterThan(0));
    expect(screen.queryByTestId('list-folders-toggle')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(leadReads(dataSource).length).toBeGreaterThan(0);
  });

  it('the personal views switcher is as before: no Share row while no folder door exists', async () => {
    server.listStatus = 501;
    mountLeads('/apps/crm/crm_lead/view/v1', { personalRows: [OWN_VIEW] });
    await listToolbar();
    fireEvent.click(screen.getByTestId('list-view-switcher'));
    await waitFor(() => expect(screen.getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    expect(screen.queryByTestId('view-switcher-share')).toBeNull();
  });
});
