/**
 * ADR-0158 D3 (E6) — the lookup field's "create the referenced record" asks the
 * action modal for `{ objectName, mode: 'create' }` and waits for the created
 * record. When the referenced object's record page serves create, that modal
 * HOSTS the page in create mode (it cannot navigate: the field sits in a
 * half-filled parent form); Save resolves the action with the new record,
 * Cancel with nothing. Any other object keeps the form modal.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup, screen } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';

vi.mock('../../views/lazyFormSurfaces.js', () => ({
  LazyModalForm: () => <div data-testid="modal-form" />,
  LazyRecordCreateView: (props: any) => (
    <div data-testid="hosted-create" data-object={props.objectName}>
      <button onClick={() => props.onCreated({ id: 'c-1', name: 'New' })}>created</button>
      <button onClick={() => props.onCancel()}>cancelled</button>
    </div>
  ),
}));

import { useActionModal } from '../useActionModal';

const OBJECTS = [{ name: 'order', label: 'Order', fields: {} }, { name: 'plain', label: 'Plain', fields: {} }];
const page = (object: string, extra: Record<string, unknown> = {}) => ({
  name: `${object}_record`, type: 'record', object, kind: 'full', isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }], ...extra,
});

function Host({ pages, onReady }: { pages: any[]; onReady: (h: ReturnType<typeof useActionModal>) => void }) {
  const meta: any = {
    apps: [], objects: OBJECTS, dashboards: [], reports: [], pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: vi.fn(async () => pages), getItem: async () => null,
    getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  return (
    <MetadataCtx.Provider value={meta}>
      <Inner onReady={onReady} />
    </MetadataCtx.Provider>
  );
}
function Inner({ onReady }: { onReady: (h: ReturnType<typeof useActionModal>) => void }) {
  const h = useActionModal({});
  onReady(h);
  return <>{h.modalElement}</>;
}

async function open(pages: any[], objectName: string, mode: string = 'create', extra: Record<string, unknown> = {}) {
  let handle!: ReturnType<typeof useActionModal>;
  render(<Host pages={pages} onReady={(h) => { handle = h; }} />);
  let result!: Promise<any>;
  await act(async () => { result = handle.modalHandler({ objectName, mode, ...extra }); });
  return { result };
}

afterEach(() => cleanup());

describe('lookup quick create (E6)', () => {
  it('(a) hosts the create-mode page when the object\'s record page serves create, and resolves with the created record', async () => {
    const { result } = await open([page('order', { serves: ['create'] })], 'order');
    expect(screen.getByTestId('hosted-create').getAttribute('data-object')).toBe('order');
    expect(screen.queryByTestId('modal-form')).toBeNull();
    await act(async () => { screen.getByText('created').click(); });
    await expect(result).resolves.toEqual({ success: true, reload: true, data: { id: 'c-1', name: 'New' } });
    expect(screen.queryByTestId('hosted-create')).toBeNull();
  });

  it('(g) Cancel resolves the action empty and writes nothing', async () => {
    const { result } = await open([page('order', { serves: ['create'] })], 'order');
    await act(async () => { screen.getByText('cancelled').click(); });
    await expect(result).resolves.toEqual({ success: false });
  });

  it('(j) control: an object whose page does not serve create keeps the form modal', async () => {
    await open([page('order')], 'order');
    expect(screen.getByTestId('modal-form')).toBeTruthy();
    expect(screen.queryByTestId('hosted-create')).toBeNull();
  });

  it('(j) control: an object with no record page keeps the form modal', async () => {
    await open([], 'plain');
    expect(screen.getByTestId('modal-form')).toBeTruthy();
  });

  it('(j) only a CREATE is hosted: an edit or view modal of an object that serves create keeps the form modal', async () => {
    await open([page('order', { serves: ['create'] })], 'order', 'edit', { recordId: 'o-1' });
    expect(screen.getByTestId('modal-form')).toBeTruthy();
    expect(screen.queryByTestId('hosted-create')).toBeNull();
    cleanup();
    await open([page('order', { serves: ['create'] })], 'order', 'view', { recordId: 'o-1' });
    expect(screen.queryByTestId('hosted-create')).toBeNull();
  });
});
