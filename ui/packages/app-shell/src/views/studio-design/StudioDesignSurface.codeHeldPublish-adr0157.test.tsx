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
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import '@objectstack/lint';

const PACKAGE_ID = 'com.acme.app';
const codec = vi.hoisted(() => ({ held: true }));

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

registerMetadataPreview('page', () => <div data-testid="stub-page-preview" />);

window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const NAV = [{ id: 'nav_p', type: 'page', pageName: 'p1' }];
const PAGE = { name: 'p1', label: 'P1', template: 'default', regions: [] };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = new URL(String(input), 'http://localhost');
    const path = url.pathname;
    if (path === '/api/v1/dev/design-source/source') {
      return codec.held ? json({ ok: true, language: 'typescript', path: 'src/p1.page.ts', text: "page('p1')", packageId: 'fixture.pkg', anchors: [] }) : json({ ok: false, code: 'NO_CODEC' }, 404);
    }
    if (path === '/api/v1/dev/design-source/evaluate') return json({ ok: true, body: PAGE });
    if (path === '/api/v1/dev/design-source/typings') return json({ ok: true, files: {} });
    if (path.startsWith('/api/v1/dev/')) return json({}, 404);
    if (path === '/api/v1/meta/_drafts') return json([{ type: 'page', name: 'p1', packageId: PACKAGE_ID }]);
    if (path === '/api/v1/meta/app') return json([{ name: 'acme_app', label: 'Acme' }]);
    if (path === '/api/v1/meta/app/acme_app/layers') return json({ code: null, overlay: null, overlayScope: null, effective: { name: 'acme_app', label: 'Acme', navigation: NAV } });
    if (path === '/api/v1/meta/page/p1' && url.searchParams.get('state') === 'draft') return json({ success: true, data: { ...PAGE, label: 'P1 draft' } });
    if (path.endsWith('/layers')) return json({ code: null, overlay: null, overlayScope: null, effective: PAGE });
    if (/^\/api\/v1\/meta\/[^/]+\/[^/]+$/.test(path)) return json({}, 404);
    return json([]);
  }) as unknown as typeof fetch);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderWorkbench() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/interfaces?surface=page:p1`]}>
        <Routes><Route path="/studio/:packageId/:tab" element={<StudioDesignSurface />} /></Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}
const publish = () => screen.getByRole('button', { name: /^Publish/ });

describe('Publish is off for a codec-held item with an unpublished edit (D1, CD-AC6)', () => {
  it('codec-held: Publish is disabled and says the item is edited in source', async () => {
    codec.held = true;
    renderWorkbench();
    await screen.findByTestId('studio-code-pane', undefined, { timeout: 8000 });
    await waitFor(() => {
      expect(publish()).toBeDisabled();
      expect(screen.getByTestId('publish-code-held-reason')).toHaveTextContent(t('engine.studio.codePane.publishBlocked', 'en-US'));
    }, { timeout: 8000 });
  });

  it('CONTROL — no codec, the same pending draft: Publish is enabled', async () => {
    codec.held = false;
    renderWorkbench();
    await waitFor(() => expect(publish()).toBeEnabled(), { timeout: 8000 });
    expect(screen.queryByTestId('studio-code-pane')).toBeNull();
    expect(screen.queryByTestId('publish-code-held-reason')).toBeNull();
  });
});
