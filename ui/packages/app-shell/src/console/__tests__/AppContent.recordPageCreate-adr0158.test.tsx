/**
 * ADR-0158 D3 — the New entrances in the console shell (CD-AC16 a, j): list, calendar, kanban and
 * mobile (all `handleEdit`), `?form=new`, and the `/new` route. Related-list New and the lookup
 * quick create are pinned in their own files.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { registerAllFields } from '@object-ui/fields';
import { MetadataCtx } from '@object-ui/react';

registerAllFields();

const probe = vi.hoisted(() => ({
  /** Every schema the global record-form modal was rendered with. */
  modalSchemas: [] as any[],
  /** Render the real `ModalForm` under the probe (the create-payload case). */
  realModal: false,
  /** What the stand-in list hands `onEdit` — the calendar's hand-off by default. */
  record: { due_date: '2026-10-20' } as Record<string, unknown> | null,
  /** The router's location, read after each navigation. */
  location: null as null | { pathname: string; search: string; state: unknown },
}));

vi.mock('@object-ui/plugin-form', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  const RealModalForm = actual.ModalForm;
  return {
    ...actual,
    ModalForm: (props: any) => {
      probe.modalSchemas.push(props.schema);
      return probe.realModal ? <RealModalForm {...props} /> : <div data-testid="modal-form" />;
    },
  };
});

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">{children}</div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));

/**
 * The object list stands in for the calendar: what reaches `AppContent` is the
 * `onEdit` call the calendar makes through `ListView`, so the list's only job
 * here is to make that call.
 */
vi.mock('../../views/ObjectView', () => ({
  ObjectView: ({ onEdit }: { onEdit: (record: unknown) => void }) => (
    <button type="button" data-testid="hand-off" onClick={() => onEdit(probe.record)}>
      hand off
    </button>
  ),
}));

vi.mock('../../views/RecordFormPage', () => ({
  RecordFormPage: () => <div data-testid="record-form-page" />,
}));
vi.mock('../../views/RecordCreateRoute', () => ({
  RecordCreateRoute: () => <div data-testid="record-create-route" />,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

/** The stock `showcase_task`, cut to the fields this card is about. */
const TASK_FIELDS = {
  title: { type: 'text', label: 'Title', required: true },
  due_date: { type: 'date', label: 'Due Date' },
};

const OBJECTS = [
  { name: 'showcase_task', label: 'Task', pluralLabel: 'Tasks', fields: TASK_FIELDS },
  { name: 'page_task', label: 'Page Task', editMode: 'page', fields: TASK_FIELDS },
  { name: 'served_order', label: 'Order', pluralLabel: 'Orders', fields: TASK_FIELDS },
  { name: 'plain_order', label: 'Plain', pluralLabel: 'Plains', fields: TASK_FIELDS },
];

const recordPage = (object: string, extra: Record<string, unknown> = {}) => ({
  name: `${object}_record`, type: 'record', object, kind: 'full', isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }], ...extra,
});
/** `served_order`'s page serves create; `plain_order`'s does not. */
const PAGES = [recordPage('served_order', { serves: ['create'] }), recordPage('plain_order')];

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name)),
  create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 't-1', ...data })),
  findOne: vi.fn(async () => null),
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const APPS = [{ name: 'showcase_app', label: 'Showcase', isDefault: true, navigation: [] }];

// One value for the whole run: effects key on these members.
const METADATA = {
  apps: APPS,
  objects: OBJECTS,
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

// objectstack#27138 — an edit dialog reads the approvals state of the record it
// edits (`useRecordApprovals`). No approval runs in this file: the approvals
// routes answer empty from one double, installed for the whole file so no read
// can reach a socket after a test body returns, and handed back in `afterAll`.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';

function LocationProbe() {
  const location = useLocation();
  probe.location = { pathname: location.pathname, search: location.search, state: location.state };
  return null;
}

const PAGE_META: any = {
  apps: APPS, objects: OBJECTS, dashboards: [], reports: [], pages: PAGES, loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => PAGES, getItem: async () => null,
  getItemsByType: () => [], getTypeStatus: () => 'ready',
};

function BackButton() {
  const nav = useNavigate();
  return <button data-testid="back" onClick={() => nav(-1)}>back</button>;
}

function mountAt(url: string) {
  return render(
    <MetadataCtx.Provider value={PAGE_META}>
      <MemoryRouter initialEntries={[url]}>
        <LocationProbe />
        <Routes>
          <Route path="/apps/:appName/*" element={<AppContent />} />
        </Routes>
      </MemoryRouter>
    </MetadataCtx.Provider>,
  );
}
async function handOffAt(objectName: string, view = 'calendar') {
  mountAt(`/apps/showcase_app/${objectName}/view/${view}`);
  fireEvent.click(await screen.findByTestId('hand-off'));
}
const lastModal = () => probe.modalSchemas[probe.modalSchemas.length - 1];

beforeEach(() => {
  probe.modalSchemas.length = 0;
  probe.realModal = false;
  probe.record = null;
  probe.location = null;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('ADR-0158 — New opens the record page in create mode (E1, E7, E9: list, calendar, kanban, mobile)', () => {
  it('(a) the list New goes to /new when the object\'s record page serves create', async () => {
    probe.record = null;
    await handOffAt('served_order', 'grid');
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    expect(probe.location?.search).toBe('');
    expect(probe.modalSchemas.filter((s) => s?.open)).toEqual([]);
  });

  it('a seeded create (a calendar day) rides the query string to the page', async () => {
    probe.record = { due_date: '2026-10-20' };
    await handOffAt('served_order');
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    expect(new URLSearchParams(probe.location!.search).get('due_date')).toBe('2026-10-20');
  });

  it('(j) control: an object whose page does not serve create opens the modal, as before', async () => {
    probe.record = null;
    await handOffAt('plain_order', 'grid');
    await waitFor(() => expect(lastModal()?.open).toBe(true));
    expect(lastModal().mode).toBe('create');
    expect(probe.location?.pathname).toBe('/apps/showcase_app/plain_order/view/grid');
  });

  it('(j) an edit of an object that serves create still opens the edit form', async () => {
    probe.record = { id: 'o-1' };
    await handOffAt('served_order', 'grid');
    await waitFor(() => expect(lastModal()?.open).toBe(true));
    expect(lastModal().mode).toBe('edit');
  });
});

describe('ADR-0158 — ?form=new (E2) and the /new route (E3)', () => {
  it('?form=new on an object that serves create is replaced by the /new page, and no modal opens', async () => {
    mountAt('/apps/showcase_app/served_order?form=new');
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    expect(probe.location?.search).toBe('');
    expect(probe.modalSchemas.filter((s) => s?.open)).toEqual([]);
  });

  it('?form=new keeps seeded values from the history entry as the page prefill', async () => {
    render(
      <MetadataCtx.Provider value={PAGE_META}>
        <MemoryRouter initialEntries={[{ pathname: '/apps/showcase_app/served_order', search: '?form=new', state: { recordFormCreateValues: { due_date: '2026-10-21' } } }]}>
          <LocationProbe />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataCtx.Provider>,
    );
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    expect(new URLSearchParams(probe.location!.search).get('due_date')).toBe('2026-10-21');
  });

  it('(j) control: ?form=new on an object without the page opens the modal as before', async () => {
    mountAt('/apps/showcase_app/plain_order?form=new');
    await waitFor(() => expect(lastModal()?.open).toBe(true));
    expect(probe.location?.pathname).toBe('/apps/showcase_app/plain_order');
  });

  it('/:object/new is the create route, which decides between the page and the form', async () => {
    mountAt('/apps/showcase_app/served_order/new');
    expect(await screen.findByTestId('record-create-route')).toBeInTheDocument();
    expect(screen.queryByTestId('record-form-page')).toBeNull();
  });
});

describe('review F4 — the redirect REPLACES, and keeps a child task\'s parent link', () => {
  it('?form=new → /new is a replace: Back does not return to ?form=new', async () => {
    render(
      <MetadataCtx.Provider value={PAGE_META}>
        <MemoryRouter initialEntries={['/apps/showcase_app/served_order', '/apps/showcase_app/served_order?form=new']} initialIndex={1}>
          <LocationProbe />
          <BackButton />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataCtx.Provider>,
    );
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order'));
    expect(probe.location?.search).toBe('');
  });

  it('a child task (?form=new&formObject=…&formLink=field:id) keeps the parent link as the page prefill', async () => {
    mountAt('/apps/showcase_app/plain_order?form=new&formObject=served_order&formLink=title%3AP-9');
    await waitFor(() => expect(probe.location?.pathname).toBe('/apps/showcase_app/served_order/new'));
    expect(new URLSearchParams(probe.location!.search).get('title')).toBe('P-9');
  });
});
