// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157 / operator decision D1 (CD-AC6): while a codec-held item carries an unpublished edit, the header's
 * Publish is disabled and says why. The control: the same pending draft on an item with no codec leaves Publish
 * enabled.
 *
 * The REAL `StudioDesignSurface` over a fetch stub (the harness of `StudioDesignSurface.publishReadOnlyReason-12303`),
 * the design-source door answered by a FIXTURE codec.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import '@objectstack/lint';

const PACKAGE_ID = 'com.acme.app';
const codec = vi.hoisted(() => ({ held: true, ledger: ['p1'] as string[], heldNames: ['p1'] as string[] }));

vi.mock('./packages-io', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, fetchPackages: vi.fn(async () => [{ id: PACKAGE_ID, name: 'Acme', writable: true }]) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => ({}) };
});
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('./StudioAiCopilot', () => ({ StudioChatDock: () => null }));
vi.mock('../metadata-admin/useMonacoFallback.js', () => ({ useMonacoFallback: () => ['unavailable', { current: null }] }));

import { StudioDesignSurface } from './StudioDesignSurface';
import { registerMetadataPreview } from '../metadata-admin/preview-registry';
import { t } from '../metadata-admin/i18n';

registerMetadataPreview('page', ({ onPatch }) => <button type="button" data-testid="stub-page-edit" onClick={() => onPatch?.({ label: 'Edited' })}>edit</button>);
const draftWrites = vi.hoisted(() => [] as string[]);

window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const NAV = [{ id: 'nav_p', type: 'page', pageName: 'p1' }, { id: 'nav_q', type: 'page', pageName: 'p2' }];
const PAGE = { name: 'p1', label: 'P1', template: 'default', regions: [] };

beforeEach(() => {
  draftWrites.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (init?.method && init.method !== 'GET' && url.pathname.startsWith('/api/v1/meta/')) { draftWrites.push(`${init.method} ${url.pathname}${url.search}`); return json({ success: true, data: {} }); }
    const path = url.pathname;
    if (path === '/api/v1/dev/design-source/source') {
      const name = url.searchParams.get('name') ?? '';
      return codec.held && codec.heldNames.includes(name) ? json({ ok: true, language: 'typescript', path: 'src/p1.page.ts', text: "page('p1')", packageId: 'fixture.pkg', anchors: [] }) : json({ ok: false, code: 'NO_CODEC' }, 404);
    }
    if (path === '/api/v1/dev/design-source/evaluate') return json({ ok: true, body: PAGE });
    if (path === '/api/v1/dev/design-source/typings') return json({ ok: true, files: {} });
    if (path.startsWith('/api/v1/dev/')) return json({}, 404);
    if (path === '/api/v1/meta/_drafts') return json(codec.ledger.map((name) => ({ type: 'page', name, packageId: PACKAGE_ID })));
    if (path === '/api/v1/meta/app') return json([{ name: 'acme_app', label: 'Acme' }]);
    if (path === '/api/v1/meta/app/acme_app/layers') return json({ code: null, overlay: null, overlayScope: null, effective: { name: 'acme_app', label: 'Acme', navigation: NAV } });
    if (/^\/api\/v1\/meta\/page\/p[12]$/.test(path) && url.searchParams.get('state') === 'draft') return json({ success: true, data: { ...PAGE, name: path.slice(-2), label: 'draft' } });
    if (path.endsWith('/layers')) return json({ code: null, overlay: null, overlayScope: null, effective: PAGE });
    if (/^\/api\/v1\/meta\/[^/]+\/[^/]+$/.test(path)) return json({}, 404);
    return json([]);
  }) as unknown as typeof fetch);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderWorkbench(surface = 'p1') {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/interfaces?surface=page:${surface}`]}>
        <Routes><Route path="/studio/:packageId/:tab" element={<StudioDesignSurface />} /></Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}
const publish = () => screen.getByRole('button', { name: /^Publish/ });

describe('Publish is off for a codec-held item with an unpublished edit (D1, CD-AC6)', () => {
  it('codec-held: Publish is disabled and says the item is edited in source', async () => {
    codec.held = true; codec.ledger = ['p1']; codec.heldNames = ['p1'];
    renderWorkbench();
    await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    await waitFor(() => {
      expect(publish()).toBeDisabled();
      expect(screen.getByTestId('publish-code-held-reason')).toHaveTextContent(t('engine.studio.codePane.publishBlocked', 'en-US'));
    }, { timeout: 8000 });
  });

  it('F1: the block outlives the leaf — opening another item does not release a codec-held draft', async () => {
    codec.held = true; codec.ledger = ['p1']; codec.heldNames = ['p1'];
    renderWorkbench('p1');
    await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    await waitFor(() => expect(publish()).toBeDisabled(), { timeout: 8000 });
    // Move to the other page: the held leaf unmounts, its draft stays on the ledger.
    fireEvent.click(await screen.findByRole('button', { name: /^p2/ }));
    await waitFor(() => expect(screen.queryByTestId('studio-code-pane')).toBeNull(), { timeout: 8000 });
    expect(publish()).toBeDisabled();
    expect(screen.getByTestId('publish-code-held-reason')).toBeInTheDocument();
  });

  it('F1: a codec-held draft left on the ledger blocks Publish though its leaf was never opened (reload)', async () => {
    codec.held = true; codec.ledger = ['p1']; codec.heldNames = ['p1'];
    renderWorkbench('p2'); // p1 is held and has a draft, but only p2 is open
    // (An empty ledger also disables Publish, with its own reason: wait for the codec-held one.)
    await waitFor(() => expect(screen.getByTestId('publish-code-held-reason')).toBeInTheDocument(), { timeout: 8000 });
    expect(publish()).toBeDisabled();
    expect(screen.queryByTestId('studio-code-pane')).toBeNull();
  });

  it('F1 CONTROL: a pending draft of an item with no codec does not block, whichever leaf is open', async () => {
    codec.held = true; codec.ledger = ['p2']; codec.heldNames = ['p1'];
    renderWorkbench('p1');
    await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    await waitFor(() => expect(publish()).toBeEnabled(), { timeout: 8000 });
    expect(screen.queryByTestId('publish-code-held-reason')).toBeNull();
  });

  it('CONTROL — no codec, the same pending draft: Publish is enabled', async () => {
    codec.held = false; codec.ledger = ['p1'];
    renderWorkbench();
    await waitFor(() => expect(publish()).toBeEnabled(), { timeout: 8000 });
    expect(screen.queryByTestId('studio-code-pane')).toBeNull();
    expect(screen.queryByTestId('publish-code-held-reason')).toBeNull();
  });
});

describe('a canvas edit of a codec-held item saves no draft (D1, live-preview finding)', () => {
  const editCanvas = async () => { fireEvent.click(await screen.findByTestId('stub-page-edit', undefined, { timeout: 8000 })); };
  it('held: the edit goes to source only; after the autosave delay no metadata write was sent', async () => {
    codec.held = true; codec.ledger = []; codec.heldNames = ['p1'];
    renderWorkbench('p1');
    await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    await editCanvas();
    await new Promise((r) => setTimeout(r, 2600));
    expect(draftWrites).toEqual([]);
  });
  it('CONTROL — no codec: the same edit autosaves a draft', async () => {
    codec.held = false; codec.ledger = [];
    renderWorkbench('p1');
    await editCanvas();
    await waitFor(() => expect(draftWrites.length).toBeGreaterThan(0), { timeout: 6000 });
  });
});

describe('a stale draft of a codec-held item can be discarded from the Changes drawer', () => {
  it('Discard sends the draft reset for the held item only', async () => {
    codec.held = true; codec.ledger = ['p1', 'p2']; codec.heldNames = ['p1'];
    renderWorkbench('p2');
    await waitFor(() => expect(screen.getByTestId('publish-code-held-reason')).toBeInTheDocument(), { timeout: 8000 });
    fireEvent.click(screen.getByRole('button', { name: /^Changes/ }));
    const toggles = await screen.findAllByTestId('draft-entry-toggle', undefined, { timeout: 8000 });
    expect(toggles).toHaveLength(2);
    const discards = await screen.findAllByTestId('draft-entry-discard');
    expect(discards).toHaveLength(1); // p1 only
    fireEvent.click(discards[0]);
    await waitFor(() => expect(draftWrites.some((w) => w.startsWith('DELETE /api/v1/meta/page/p1') && w.includes('state=draft'))).toBe(true), { timeout: 6000 });
    expect(draftWrites.some((w) => w.includes('/page/p2'))).toBe(false);
    // The discard refreshes the pending list and the rail; let those reads land inside the test, on the stub.
    await waitFor(() => expect(screen.queryByTestId('draft-entry-discard')).toBeNull(), { timeout: 6000 });
    await new Promise((r) => setTimeout(r, 800));
  });
});
