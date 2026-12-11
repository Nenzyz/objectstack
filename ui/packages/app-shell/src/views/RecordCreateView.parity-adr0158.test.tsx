/**
 * ADR-0158 — real-block parity (CD-AC16 b, review F4).
 *
 * The stand-in blocks in `RecordCreateView.test.tsx` prove the host. This file
 * mounts the REAL record blocks (`@object-ui/plugin-detail`) once through
 * `RecordDetailView` over a saved record and once through `RecordCreateRoute`
 * over a draft, from the SAME authored page, and holds:
 *
 *   - the create page draws the same section headings and field labels, in the
 *     same order, as the saved record's page (the layout is one layout);
 *   - the blocks that need a saved id (a related list, the activity stream) are
 *     drawn on the saved page and are absent from the create page;
 *   - the create page makes no data-source read at all.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';
// Registers the real `record:*` blocks.
import '@object-ui/plugin-detail';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({ MetadataPanel: () => null, useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }) }));

import { RecordDetailView } from './RecordDetailView';
import { RecordCreateRoute } from './RecordCreateRoute';
import { NavigationProvider } from '../context/NavigationContext';

const OBJECT = {
  name: 'parity_order',
  label: 'Parity Order',
  fields: {
    name: { type: 'text', label: 'Order Number' },
    amount: { type: 'number', label: 'Order Amount' },
    qty: { type: 'number', label: 'Order Quantity' },
    notes: { type: 'textarea', label: 'Order Notes' },
  },
};
const LINE = { name: 'parity_line', label: 'Parity Line', fields: { order: { type: 'lookup', reference: 'parity_order', label: 'Order' }, name: { type: 'text', label: 'Line' } } };

const PAGE = {
  name: 'parity_order_record', label: 'Parity', type: 'record', object: 'parity_order', kind: 'full', isDefault: true, serves: ['create'],
  regions: [{
    name: 'main',
    components: [
      { type: 'record:details', properties: { sections: [
        { label: 'Primary Section', fields: ['amount', 'qty'] },
        { label: 'Extra Section', fields: ['notes'] },
      ] } },
      { type: 'record:related_list', properties: { objectName: 'parity_line', relationshipField: 'order', title: 'Lines Panel' } },
    ],
  }],
};

const labels = ['Primary Section', 'Order Amount', 'Order Quantity', 'Extra Section', 'Order Notes'];

function metadata() {
  return {
    apps: [{ name: 'demo' }], objects: [OBJECT, LINE], dashboards: [], reports: [], pages: [PAGE], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [PAGE], getItem: async () => null,
    getItemsByType: () => [PAGE], getTypeStatus: () => 'ready',
  } as never;
}
function dataSource() {
  return {
    find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
    findOne: vi.fn(async () => ({ id: 'O-1', name: 'ORD-1', amount: 5, notes: 'n' })),
    create: vi.fn(async (_o: string, row: any) => ({ id: 'O-2', ...row })),
    update: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async (n: string) => (n === 'parity_line' ? LINE : OBJECT)),
    getRecordPage: undefined,
    onMutation: vi.fn(() => () => {}),
  };
}

function mount(url: string, ds: ReturnType<typeof dataSource>) {
  const objects = [OBJECT, LINE];
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MetadataCtx.Provider value={metadata()}>
        <NavigationProvider>
          <Routes>
            <Route path="/apps/:appName/:objectName/new" element={<RecordCreateRoute dataSource={ds as never} objects={objects} />} />
            <Route path="/apps/:appName/:objectName/record/:recordId" element={<RecordDetailView dataSource={ds as never} objects={objects as never} onEdit={() => {}} />} />
          </Routes>
        </NavigationProvider>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
}

/** The labels, in document order, that the page draws. */
function drawnOrder(): string[] {
  const text = document.body.textContent ?? '';
  return labels
    .map((l) => ({ l, at: text.indexOf(l) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.l);
}

beforeAll(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('real-block parity: RecordCreateView vs RecordDetailView (CD-AC16 b)', () => {
  it('the create page draws the saved page\'s sections and fields in the same order', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ allowed: true, data: [] }), text: async () => '{}' })));
    const saved = dataSource();
    mount('/apps/demo/parity_order/record/O-1', saved);
    await waitFor(() => expect(saved.findOne).toHaveBeenCalled());
    await screen.findByText('Order Amount');
    const onSaved = drawnOrder();
    expect(onSaved).toEqual(labels);
    cleanup();

    const draft = dataSource();
    mount('/apps/demo/parity_order/new', draft);
    await screen.findByText('Order Amount');
    expect(drawnOrder()).toEqual(onSaved);
  });

  it('the saved page draws the related list; the create page leaves it out and reads nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ allowed: true, data: [] }), text: async () => '{}' })));
    const saved = dataSource();
    mount('/apps/demo/parity_order/record/O-1', saved);
    await screen.findByText('Order Amount');
    await waitFor(() => expect(saved.find).toHaveBeenCalled());
    cleanup();

    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }), text: async () => '{}' }));
    vi.stubGlobal('fetch', fetchSpy);
    const draft = dataSource();
    mount('/apps/demo/parity_order/new', draft);
    await screen.findByText('Order Amount');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Lines Panel')).toBeNull();
    expect(draft.find).not.toHaveBeenCalled();
    expect(draft.findOne).not.toHaveBeenCalled();
    expect(draft.create).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
