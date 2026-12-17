/**
 * ADR-0158 — the record page in create mode: CD-AC16 (fork half), a–j.
 *
 * Mapping (criterion → test):
 *   (a) every entrance opens the page ........ this file: "/new renders the page, not the form"; entrances: see
 *       AppContent.recordPageCreate-adr0158.test.tsx, RelatedRecordActionsBridge.recordPageCreate-adr0158.test.tsx,
 *       useActionModal.recordPageCreate-adr0158.test.tsx
 *   (b) same layout as Edit .................. "draws the page's blocks in authored order, minus id-bound ones"
 *   (c) no request needs an id ............... "no read or write mentions an id while creating"
 *   (d) prefill and defaults ................. "opens on defaults and the query-string prefill"
 *   (e) validation ........................... "Save is blocked on the client for an empty required field" (+ server backstop)
 *   review fixes (F1-F4) ..................... see the 'review fixes' describe at the foot of this file
 *   (f) save ................................. "Save inserts once and replaces the URL with /record/:id"
 *   (g) cancel and back ...................... "Cancel writes nothing and returns to the list"
 *   (h) permissions .......................... "a user who cannot create gets the refusal, not the page"
 *   (i) locales .............................. "Save and Cancel read the detail bundle in the page language"
 *   (j) nothing else changes ................. "an object whose page does not serve create renders the form"
 *
 * The record blocks are small stand-ins registered for the test: this file
 * pins the host (selection, draft, save, hand-off, prune), not the blocks.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { PermissionProvider } from '@object-ui/permissions';
import { MetadataCtx, useInlineEdit, useRecordContext } from '@object-ui/react';
import { RecordCreateRoute } from './RecordCreateRoute';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('./RecordFormPage', () => ({ RecordFormPage: ({ mode }: { mode: string }) => <div data-testid="object-form">form:{mode}</div> }));

const OBJECT = {
  name: 'order',
  label: 'Order',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    account: { type: 'lookup', label: 'Account', reference_to: 'account' },
    status: { type: 'select', label: 'Status', defaultValue: 'draft', options: [{ value: 'draft', label: 'Draft' }] },
    // required, not drawn by the page: a hook fills it, so the client must not block on it
    hooked: { type: 'number', label: 'Hooked', required: true },
    // required boolean: seeded false by the form, always satisfied
    approved: { type: 'boolean', label: 'Approved', required: true },
    code: { type: 'text', label: 'Code', readonly: true },
  },
};
const OTHER = { name: 'invoice', label: 'Invoice', fields: { name: { type: 'text', label: 'Name' } } };

const page = (name: string, object: string, extra: Record<string, unknown> = {}) => ({
  name, label: name, type: 'record', object, kind: 'full', isDefault: true,
  regions: [{ name: 'main', components: [
    { type: 'record:highlights', properties: { fields: ['name'] } },
    { type: 'record:details', properties: { sections: [{ label: 'Main', fields: ['name', 'account', 'status'] }] } },
    { type: 'record:related_list', properties: { objectName: 'line', relationshipField: 'order' } },
    { type: 'record:activity' },
  ] }],
  ...extra,
});

/** Stand-ins: details edits through the session; the id-bound ones would ask for the parent id. */
function Details() {
  const inline = useInlineEdit();
  const ctx = useRecordContext();
  const staged = { ...(ctx?.data ?? {}), ...(inline?.draft ?? {}) } as Record<string, any>;
  return (
    <div data-testid="details" data-record-id={String(ctx?.recordId ?? '')}>
      <span data-testid="v-status">{String(staged.status ?? '')}</span>
      <span data-testid="v-account">{String(staged.account ?? '')}</span>
      <input aria-label="name" value={String(staged.name ?? '')} onChange={(e) => inline?.setField('name', e.target.value)} />
      <input aria-label="status" value={String(staged.status ?? '')} onChange={(e) => inline?.setField('status', e.target.value)} />
    </div>
  );
}
function IdBound({ label }: { label: string }) {
  const ctx = useRecordContext();
  void (ctx?.dataSource as any)?.find?.('line', { $filter: { order: ctx?.recordId ?? '<none>' } });
  return <div data-testid={`idbound-${label}`} />;
}

const registered: string[] = [];
beforeAll(() => {
  const reg = (type: string, component: React.ComponentType<any>) => {
    ComponentRegistry.register(type, component, { namespace: undefined as never, label: type } as never);
    registered.push(type);
  };
  reg('record:highlights', () => <div data-testid="highlights" />);
  reg('record:details', Details);
  reg('record:related_list', () => <IdBound label="related" />);
  reg('record:activity', () => <IdBound label="activity" />);
});
afterAll(() => { for (const t of registered) ComponentRegistry.unregister(t); });
afterEach(() => cleanup());

function Where() {
  const l = useLocation();
  const nav = useNavigate();
  return (
    <>
      <div data-testid="where">{l.pathname}{l.search}</div>
      <button data-testid="history-back" onClick={() => nav(-1)}>back</button>
    </>
  );
}

function dataSourceOf() {
  const calls: Array<[string, ...unknown[]]> = [];
  const log = (name: string, ...a: unknown[]) => { calls.push([name, ...a]); };
  const ds: any = {
    create: vi.fn(async (obj: string, values: any) => { log('create', obj, values); return { id: 'new-1', ...values }; }),
    find: vi.fn(async (...a: unknown[]) => { log('find', ...a); return { data: [] }; }),
    findOne: vi.fn(async (...a: unknown[]) => { log('findOne', ...a); return null; }),
    update: vi.fn(async (...a: unknown[]) => { log('update', ...a); return {}; }),
    getRecordPage: vi.fn(async (...a: unknown[]) => { log('getRecordPage', ...a); return {}; }),
    getObjectSchema: vi.fn(async () => OBJECT),
    onMutation: vi.fn(() => () => {}),
  };
  return { ds, calls };
}

function mount(opts: {
  ds: any; url?: string; entries?: any[]; index?: number; state?: unknown; pages?: any[]; objects?: any[]; wrap?: (n: React.ReactElement) => React.ReactElement; language?: string;
}) {
  const pages = opts.pages ?? [page('order_record', 'order', { serves: ['create'] })];
  const objects = opts.objects ?? [OBJECT, OTHER];
  const meta: any = {
    apps: [{ name: 'sales' }], objects, dashboards: [], reports: [], pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => pages, getItem: async () => null,
    getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  const wrap = opts.wrap ?? ((n) => n);
  return render(
    wrap(
      <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MetadataCtx.Provider value={meta}>
          <MemoryRouter initialEntries={opts.entries ?? [{ pathname: (opts.url ?? '/apps/sales/order/new').split('?')[0], search: (opts.url ?? '').includes('?') ? '?' + (opts.url as string).split('?')[1] : '', state: opts.state }]} initialIndex={opts.index}>
            <Routes>
              <Route path="/apps/:appName/:objectName/new" element={<><Where /><RecordCreateRoute dataSource={opts.ds} objects={objects} /></>} />
              <Route path="/apps/:appName/:objectName" element={<><Where /><div data-testid="list" /></>} />
              <Route path="/apps/:appName/:objectName/record/:recordId" element={<><Where /><div data-testid="saved" /></>} />
            </Routes>
          </MemoryRouter>
        </MetadataCtx.Provider>
      </I18nProvider>,
    ),
  );
}

describe('RecordCreateRoute: the record page in create mode (ADR-0158)', () => {
  it('(a)(j) /new renders the page, not the form, when the page serves create', async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    expect(screen.queryByTestId('object-form')).toBeNull();
  });

  it('(j) an object whose page does not serve create renders the form, exactly as before', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, pages: [page('order_record', 'order')] });
    await screen.findByTestId('object-form');
    expect(screen.queryByTestId('details')).toBeNull();
  });

  it('(j) an object with no record page at all renders the form', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, pages: [], url: '/apps/sales/invoice/new' });
    await screen.findByTestId('object-form');
  });

  it("(b) draws the page's blocks in authored order, minus the id-bound ones", async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    expect(screen.getByTestId('highlights')).toBeTruthy();
    expect(screen.queryByTestId('idbound-related')).toBeNull();
    expect(screen.queryByTestId('idbound-activity')).toBeNull();
    const order = [...document.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid'));
    expect(order.indexOf('highlights')).toBeLessThan(order.indexOf('details'));
  });

  it('(c) no read or write mentions an id while creating', async () => {
    const { ds, calls } = dataSourceOf();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount({ ds });
    await screen.findByTestId('details');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByTestId('details').getAttribute('data-record-id')).toBe('');
    // The only calls a create may make are the insert. A stand-in block that was NOT left out
    // would have asked for the line items of order `undefined`.
    expect(calls.filter(([n]) => n !== 'create')).toEqual([]);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('(d) opens on defaults and the query-string prefill; the prefill wins per field', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, url: '/apps/sales/order/new?account=a1&status=open' });
    await screen.findByTestId('details');
    expect(screen.getByTestId('v-account').textContent).toBe('a1');
    expect(screen.getByTestId('v-status').textContent).toBe('open');
  });

  it('(d) control: with no prefill the declared default shows', async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    expect(screen.getByTestId('v-status').textContent).toBe('draft');
  });

  it('(f) Save inserts once with defaults, prefill and edits, and replaces the URL with /record/:id', async () => {
    const { ds, calls } = dataSourceOf();
    mount({ ds, url: '/apps/sales/order/new?account=a1' });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    const save = screen.getByRole('button', { name: /save/i });
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByTestId('saved');
    expect(calls.filter(([n]) => n === 'create')).toEqual([['create', 'order', { account: 'a1', status: 'draft', name: 'Deal' }]]);
    expect(screen.getByTestId('where').textContent).toBe('/apps/sales/order/record/new-1');
  });

  it('(e) Save is blocked on the client while a required field is empty; nothing is sent', async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByText(/Name is required/);
    expect(ds.create).not.toHaveBeenCalled();
    expect(screen.queryByTestId('saved')).toBeNull();
    // control: once the field has a value the insert goes out
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledTimes(1);
  });

  it("(e) the server's refusal stays the backstop: shown beside its field, the page stays, a retry inserts", async () => {
    const { ds } = dataSourceOf();
    ds.create = vi.fn()
      .mockRejectedValueOnce({ code: 'VALIDATION_FAILED', message: 'Validation failed', details: { code: 'VALIDATION_FAILED', fields: [{ field: 'account', message: 'Account is closed' }] } })
      .mockResolvedValueOnce({ id: 'new-2' });
    mount({ ds });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByText(/Account is closed/);
    expect(screen.queryByTestId('saved')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledTimes(2);
  });

  it('(g) Cancel writes nothing and returns to the list', async () => {
    const { ds, calls } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await screen.findByTestId('list');
    expect(calls.filter(([n]) => n === 'create' || n === 'update')).toEqual([]);
  });

  it('(h) a user who cannot create gets the refusal, not the page', async () => {
    const { ds } = dataSourceOf();
    const permissions = [{ object: 'order', roles: { viewer: { actions: ['read'] } } }];
    mount({ ds, wrap: (n) => <PermissionProvider roles={[]} userRoles={['viewer']} permissions={permissions as never}>{n}</PermissionProvider> });
    await screen.findByTestId('create-refused');
    expect(screen.queryByTestId('details')).toBeNull();
  });

  it('(h) control: a user who can create gets the page', async () => {
    const { ds } = dataSourceOf();
    const permissions = [{ object: 'order', roles: { editor: { actions: ['read', 'create'] } } }];
    mount({ ds, wrap: (n) => <PermissionProvider roles={[]} userRoles={['editor']} permissions={permissions as never}>{n}</PermissionProvider> });
    await screen.findByTestId('details');
  });

  it('(i) Save and Cancel read the detail bundle in the page language', async () => {
    const { builtInLocales } = await import('@object-ui/i18n/locales');
    const detail = (lang: string) => (builtInLocales as any)[lang]?.detail ?? {};
    expect(detail('uk').save).toBeTruthy();
    const { ds } = dataSourceOf();
    mount({ ds, language: 'uk' });
    await screen.findByTestId('details');
    expect(screen.getByRole('button', { name: detail('uk').save })).toBeTruthy();
    expect(screen.getByRole('button', { name: detail('uk').cancel })).toBeTruthy();
    cleanup();
    mount({ ds, language: 'en' });
    await screen.findByTestId('details');
    expect(screen.getByRole('button', { name: detail('en').save })).toBeTruthy();
  });
});


// ───────────────────────── review fixes (cdfork3-review.md) ─────────────────────────
describe('review fixes: F1 AI-chat draft, F2 leave guard, F4 pins', () => {
  it('F1 the AI-chat "Open the full form" values (router state) prefill the page; the query string wins per field', async () => {
    const { ds } = dataSourceOf();
    mount({
      ds, url: '/apps/sales/order/new?account=a-query',
      state: { recordFormAiDraft: { values: { account: 'a-ai', status: 'open' } } },
    });
    await screen.findByTestId('details');
    expect(screen.getByTestId('v-status').textContent).toBe('open');
    expect(screen.getByTestId('v-account').textContent).toBe('a-query');
  });

  it('F1 control: with no router state the defaults show', async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    expect(screen.getByTestId('v-status').textContent).toBe('draft');
  });

  it('F2 a dirty draft asks before an in-app link leaves; a pristine one does not', async () => {
    const { ds } = dataSourceOf();
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: confirm });
    mount({ ds, wrap: (n) => <>{n}<a href="/apps/sales/other" data-testid="away" onClick={(e) => e.preventDefault()}>away</a></> });
    await screen.findByTestId('details');
    fireEvent.click(screen.getByTestId('away'));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByTestId('away'));
    expect(confirm).toHaveBeenCalledTimes(1);
    delete (window as any).confirm;
  });

  it('F2 Cancel and a successful Save do not ask (the click is the confirmation)', async () => {
    const { ds } = dataSourceOf();
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: confirm });
    mount({ ds, wrap: (n) => <>{n}<a href="/apps/sales/other" data-testid="away">away</a></> });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await screen.findByTestId('list');
    fireEvent.click(screen.getByTestId('away'));
    expect(confirm).not.toHaveBeenCalled();
    delete (window as any).confirm;
  });

  it('F4 a staged edit of a DEFAULTED field is what Save sends (draft beats default)', async () => {
    const { ds } = dataSourceOf();
    mount({ ds });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.change(screen.getByLabelText('status'), { target: { value: 'won' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledWith('order', { status: 'won', name: 'Deal' });
  });

  it('F4 the hand-off after Save REPLACES the create entry: Back lands on the origin, not a blank create page', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, entries: ['/apps/sales/order', '/apps/sales/order/new'], index: 1 });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    fireEvent.click(screen.getByTestId('history-back'));
    await screen.findByTestId('list');
    expect(screen.getByTestId('where').textContent).toBe('/apps/sales/order');
  });
});

describe('review R1/N13: the client check judges only what the page draws; prefill is writable fields only', () => {
  it('R1 a required field the page does not draw, and a required boolean, do not block a valid save', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, pages: [page('order_record', 'order', { serves: ['create'], regions: [{ name: 'main', components: [
      { type: 'record:details', properties: { sections: [{ label: 'S', fields: ['name', 'status'] }] } },
    ] }] })] });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledTimes(1);
  });

  it('R1 control: the same required field IS checked when the page draws it', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, pages: [page('order_record', 'order', { serves: ['create'], regions: [{ name: 'main', components: [
      { type: 'record:details', properties: { sections: [{ label: 'S', fields: ['name', 'hooked'] }] } },
    ] }] })] });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByText(/Hooked is required/);
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('N13 a readonly or undeclared key in the query/AI prefill is not sent; a writable one, drawn or not, is', async () => {
    const { ds } = dataSourceOf();
    mount({
      ds, url: '/apps/sales/order/new?code=HACK&account=a1&nope=1',
      state: { recordFormAiDraft: { values: { code: 'AI', hooked: 7 } } },
      pages: [page('order_record', 'order', { serves: ['create'], regions: [{ name: 'main', components: [
        { type: 'record:details', properties: { sections: [{ label: 'S', fields: ['name'] }] } },
      ] }] })],
    });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledWith('order', { status: 'draft', account: 'a1', hooked: 7, name: 'Deal' });
  });

  it('F2 a successful Save does not ask before the hand-off', async () => {
    const { ds } = dataSourceOf();
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: confirm });
    mount({ ds });
    await screen.findByTestId('details');
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Deal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    const a = document.createElement('a');
    a.href = '/apps/sales/elsewhere';
    a.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(a);
    fireEvent.click(a);
    expect(confirm).not.toHaveBeenCalled();
    a.remove();
    delete (window as any).confirm;
  });

  it('N14 a bare record:details does not make an undrawn, hook-filled required field block the save', async () => {
    const { ds } = dataSourceOf();
    mount({ ds, pages: [page('order_record', 'order', { serves: ['create'], regions: [{ name: 'main', components: [{ type: 'record:details' }] }] })] });
    await screen.findByTestId('details');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await screen.findByTestId('saved');
    expect(ds.create).toHaveBeenCalledTimes(1);
  });
});
