// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157 (F-CD3): the docked TypeScript pane inside the real `InterfacesPillar`, over a mocked metadata
 * client whose design-source doors answer for a FIXTURE codec (a toy vocabulary, no real package).
 *
 *   CD-AC3  the pane is docked beside the canvas (same row, no sheet); an item without a codec has no pane ... all cases
 *   CD-AC5  a pane edit reaches the canvas draft through `evaluate`, with no restart ................ "pane edit"
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';

const studio = vi.hoisted(() => ({ client: undefined as unknown }));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => studio.client, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => ({}) };
});
vi.mock('../metadata-admin/useMonacoFallback.js', () => ({ useMonacoFallback: () => ['unavailable', { current: null }] }));

import { InterfacesPillar } from './StudioDesignSurface';
import { registerMetadataPreview } from '../metadata-admin/preview-registry';
import '@objectstack/lint';

const NAV = [{ id: 'nav_p', type: 'page', pageName: 'p1' }];
const PAGE = { name: 'p1', label: 'P1', template: 'default', regions: [] };

const METADATA = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [{ name: 'p1', label: 'P1' }],
  loading: false, error: null, refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
};

function client(source: unknown) {
  return {
    list: vi.fn(async (type: string) => (type === 'app' ? [{ name: 'acme_app', label: 'Acme' }] : [])),
    listDrafts: vi.fn(async () => []),
    layered: vi.fn(async (type: string, name: string) =>
      type === 'app' ? { effective: { name: 'acme_app', label: 'Acme', navigation: NAV } } : { effective: type === 'page' ? PAGE : { name } }),
    getDraft: vi.fn(async () => null),
    save: vi.fn(async () => ({})),
    get: vi.fn(async () => PAGE),
    reset: vi.fn(async () => ({})),
    designSource: vi.fn(async () => source),
    designTypings: vi.fn(async () => ({})),
    designEvaluate: vi.fn(async (_t: string, _n: string, text: string) => ({ ok: true, body: { ...PAGE, label: text } })),
    designApply: vi.fn(async () => ({ path: 'src/p1.page.ts', text: '', applied: [], refused: [] })),
    designWrite: vi.fn(async () => ({ path: 'src/p1.page.ts' })),
    subscribeDevEvents: vi.fn(() => () => undefined),
  };
}

const SOURCE = { language: 'typescript' as const, path: 'src/p1.page.ts', text: "page('p1')", packageId: 'fixture.pkg', anchors: [] };

function renderPillar() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={METADATA as never}>
        <MemoryRouter initialEntries={['/studio/com.acme.app/interfaces?surface=page:p1']}>
          <InterfacesPillar packageId="com.acme.app" />
        </MemoryRouter>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

// A page designer is a registered preview; a stub makes the leaf editable without the real page canvas.
registerMetadataPreview('page', () => <div data-testid="stub-page-preview" />);

beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('StudioDesignSurface.codePane-adr0157', () => {
  it('a codec-held page: the pane is docked in the canvas row and shows the file', async () => {
    studio.client = client(SOURCE);
    renderPillar();
    const pane = await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    expect(screen.getByTestId('studio-code-pane-textarea')).toHaveValue("page('p1')");
    expect(screen.getByTestId('studio-code-pane-path')).toHaveTextContent('src/p1.page.ts');
    const canvas = screen.getByTestId('if-canvas-main');
    // Docked: a sibling of the canvas in one row, not a dialog over it.
    expect(pane.parentElement).toBe(canvas.parentElement);
    expect(pane.closest('[role="dialog"]')).toBeNull();
    expect((studio.client as ReturnType<typeof client>).designSource).toHaveBeenCalledWith('page', 'p1');
  });

  it('an item without a codec has no pane, and the canvas is as before', async () => {
    studio.client = client(null);
    renderPillar();
    await screen.findByTestId('if-canvas-main', undefined, { timeout: 8000 });
    await waitFor(() => expect((studio.client as ReturnType<typeof client>).designSource).toHaveBeenCalled(), { timeout: 8000 });
    expect(screen.queryByTestId('studio-code-pane')).toBeNull();
  });

  it('a pane edit is evaluated on the server and reaches the canvas draft', async () => {
    const c = client(SOURCE);
    studio.client = c;
    renderPillar();
    const ta = await screen.findByTestId('studio-code-pane-textarea', undefined, { timeout: 8000 });
    fireEvent.change(ta, { target: { value: "page('p1', 'edited')" } });
    await waitFor(() => expect(c.designEvaluate).toHaveBeenCalledWith('page', 'p1', "page('p1', 'edited')"), { timeout: 8000 });
    expect(c.designWrite).not.toHaveBeenCalled(); // nothing is written until Save
    await waitFor(() => expect(screen.getByTestId('studio-code-pane-unsaved')).toBeInTheDocument());
  });
});
