/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * [AC16, CD1 review finding 1] The Changes dialog lists what the open package
 * route holds. An App's customization pair is shared by its member packages, so
 * its `_drafts` ledger carries every member's edits; the dialog (like the
 * count) narrows it with `holdsPackage`, and Publish from the dialog names the
 * same route so the server ships the same drafts.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (_k: string, o?: Record<string, unknown> & { defaultValue?: string }) =>
      (o?.defaultValue ?? _k).replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(o?.[key] ?? '')),
    language: 'en',
  }),
}));

import { DraftChangesPanel } from '../DraftChangesPanel';
import { routeHoldsPackage } from '../usePendingDrafts';

const PAIR = 'app.vendor.crm.custom';
const ledger = [
  { type: 'page', name: 'member_page', packageId: PAIR, label: 'Member page', overridesPackage: 'app.team.orders' },
  { type: 'page', name: 'holder_page', packageId: PAIR, label: 'Holder page', overridesPackage: 'app.vendor.crm' },
  { type: 'page', name: 'pair_added', packageId: PAIR, label: 'Pair added' },
];

function stubServer() {
  const ok = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/_drafts')) return ok({ drafts: ledger });
      return { ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DraftChangesPanel holdsPackage', () => {
  it('the holder route lists its own drafts and the undeclared one, not the member\'s', async () => {
    stubServer();
    render(<DraftChangesPanel open onOpenChange={() => {}} packageId={PAIR} holdsPackage="app.vendor.crm" />);
    await screen.findByText('Holder page');
    expect(screen.getByText('Pair added')).toBeInTheDocument();
    expect(screen.queryByText('Member page')).toBeNull();
  });

  it('the member route lists its own drafts, not the holder\'s', async () => {
    stubServer();
    render(<DraftChangesPanel open onOpenChange={() => {}} packageId={PAIR} holdsPackage="app.team.orders" />);
    await screen.findByText('Member page');
    expect(screen.queryByText('Holder page')).toBeNull();
  });

  it('without holdsPackage (the App-level view) every draft is listed', async () => {
    stubServer();
    render(<DraftChangesPanel open onOpenChange={() => {}} packageId={PAIR} />);
    await waitFor(() => expect(screen.getByText('Member page')).toBeInTheDocument());
    expect(screen.getByText('Holder page')).toBeInTheDocument();
  });
});

describe('routeHoldsPackage (finding 2)', () => {
  it('a route whose drafts are another package\'s pair holds by its own id', () => {
    expect(routeHoldsPackage('app.team.orders', PAIR)).toBe('app.team.orders');
  });
  it('a route that is itself the pair, or has no pair, filters nothing', () => {
    expect(routeHoldsPackage(PAIR, PAIR)).toBeNull();
    expect(routeHoldsPackage('app.solo', null)).toBeNull();
    expect(routeHoldsPackage(null, null)).toBeNull();
  });
});
