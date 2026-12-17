// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0158 D3 (E5) — New on a related list inside a record page. When the
 * child object's record page serves create, New opens that page in create mode
 * with the parent link as the prefill; every other child keeps the modal and
 * its `formLink` parent link.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import '@testing-library/jest-dom';
import { MetadataCtx, RecordContextProvider, SchemaRenderer, type MetadataContextValue } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
// Registers `record:related_list` — the block a record page draws a related
// list with. Module scope on purpose (AGENTS.md, test discipline).
import '@object-ui/plugin-detail';

import { RelatedRecordActionsBridge } from '../RelatedRecordActionsBridge';
import { parseUrlFilterTriples } from '../drillUrlFilters';

/** Desktop, pinned (objectui#8399): under 768px a table related list is a card gallery. */
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

afterEach(() => cleanup());

const APP = 'demo';
const PARENT_ROUTE = `/apps/${APP}/project/record/P-1`;

const childOf = (projectField: Record<string, unknown>) => ({
  name: 'task',
  label: 'Task',
  fields: { name: { type: 'text', label: 'Name' }, project: projectField },
});
const SINGLE = childOf({ type: 'lookup', reference: 'project', label: 'Project' });
const MULTI = childOf({ type: 'lookup', reference: 'project', label: 'Projects', multiple: true });

/** Two rows, under the spec's default `limit` of 5: every row fits on the list. */
const ROWS = [
  { id: 't1', name: 'Write spec', project: 'P-1' },
  { id: 't2', name: 'Review spec', project: 'P-1' },
];

/** `task`'s record page; `serves` is the one thing the cases change. */
const taskPage = (extra: Record<string, unknown> = {}) => ({
  name: 'task_record', type: 'record', object: 'task', kind: 'full', isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'record:details' }] }], ...extra,
});
let PAGES: unknown[] = [];

const metadataFor = (child: ReturnType<typeof childOf>): MetadataContextValue => ({
  apps: [],
  objects: [child],
  dashboards: [],
  reports: [],
  pages: PAGES,
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: (async () => child) as unknown as MetadataContextValue['getItem'],
  getItemsByType: () => [],
  getTypeStatus: () => 'ready' as const,
});

/** The router's own location: where a click took us. */
function RouterLocation() {
  const location = useLocation();
  return <output data-testid="router-location">{`${location.pathname}${location.search}`}</output>;
}

/** The role-based provider, letting `viewer` read `task` with the named fields denied. */
const denying = (fields: string[]) => (node: React.ReactElement) => (
  <PermissionProvider
    roles={[]}
    userRoles={['viewer']}
    permissions={
      [
        {
          object: 'task',
          roles: { viewer: { actions: ['read'], fieldPermissions: fields.map((field) => ({ field, read: false })) } },
        },
      ] as never
    }
  >
    {node}
  </PermissionProvider>
);

function mount({
  child = SINGLE,
  properties = {},
  wrap = (node: React.ReactElement) => node,
}: {
  child?: ReturnType<typeof childOf>;
  properties?: Record<string, unknown>;
  wrap?: (node: React.ReactElement) => React.ReactElement;
} = {}) {
  const dataSource = {
    find: vi.fn(async () => ROWS),
    getObjectSchema: vi.fn(async () => child),
  };
  const doc = {
    type: 'record:related_list',
    properties: { objectName: 'task', relationshipField: 'project', columns: ['name'], ...properties },
  };
  return render(
    <MetadataCtx.Provider value={metadataFor(child)}>
      <MemoryRouter initialEntries={[PARENT_ROUTE]}>
        {wrap(
          <RelatedRecordActionsBridge
            appName={APP}
            objects={[child]}
            dataSource={dataSource}
            parentObjectName="project"
            parentRecordId="P-1"
            parentTitle="Launch"
            parentRecord={{ id: 'P-1', name: 'Launch' }}
          >
            <RecordContextProvider objectName="project" recordId="P-1" dataSource={dataSource as never}>
              <SchemaRenderer schema={doc as never} />
            </RecordContextProvider>
          </RelatedRecordActionsBridge>,
        )}
        <RouterLocation />
      </MemoryRouter>
    </MetadataCtx.Provider>,
  );
}


const newButton = () => screen.getByRole('button', { name: /^(\+\s*)?new\b/i });
const where = () => screen.getByTestId('router-location').textContent ?? '';

describe('ADR-0158 D3 (E5) — New on a related list', () => {
  it("(a)(d) opens the child's create page with the parent as the prefill when its record page serves create", async () => {
    PAGES = [taskPage({ serves: ['create'] })];
    mount();
    await screen.findByText('Write spec');
    fireEvent.click(newButton());
    await waitFor(() => expect(where()).toBe('/apps/demo/task/new?project=P-1'));
  });

  it('(j) control: the same list on an object whose page does not serve create opens the modal, parent linked', async () => {
    PAGES = [taskPage()];
    mount();
    await screen.findByText('Write spec');
    fireEvent.click(newButton());
    await waitFor(() => expect(where()).toContain('form=new'));
    expect(where()).toContain('formObject=task');
    expect(where()).toContain('formLink=project%3AP-1');
  });

  it('(j) control: an object with no record page at all opens the modal', async () => {
    PAGES = [];
    mount();
    await screen.findByText('Write spec');
    fireEvent.click(newButton());
    await waitFor(() => expect(where()).toContain('form=new'));
  });
});
