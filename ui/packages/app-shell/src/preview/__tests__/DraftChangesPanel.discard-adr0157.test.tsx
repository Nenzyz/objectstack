// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157 D1 / live-preview finding: a pending draft the host allows discarding (a codec-held item's stale draft)
 * has a Discard control in the Changes drawer; the host discards it, the row leaves the list. Entries the host
 * does not allow, and a panel with no host handler, draw no control.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (_k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? _k, language: 'en' }),
}));

import { DraftChangesPanel, type DraftChangeEntry } from '../DraftChangesPanel';

const ROWS = [
  { type: 'page', name: 'held_page', packageId: 'com.x', label: 'Held' },
  { type: 'page', name: 'plain_page', packageId: 'com.x', label: 'Plain' },
];
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/_drafts')) return ok({ drafts: ROWS });
  if (/\/meta\/[a-z_]+(\?|$)/.test(url)) return ok([]);
  return { ok: false, status: 404, json: async () => ({}) };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockClear(); });

async function renderPanel(props: Partial<React.ComponentProps<typeof DraftChangesPanel>> = {}) {
  vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
  render(<DraftChangesPanel open onOpenChange={() => {}} packageId="com.x" {...props} />);
  await waitFor(() => expect(screen.getAllByTestId('draft-entry-toggle')).toHaveLength(ROWS.length));
}
const rowOf = (text: string) => screen.getByText(text).closest('li') as HTMLElement;

describe('Discard in the Changes drawer', () => {
  it('draws a Discard for an entry the host allows, calls the host with that entry, and drops the row', async () => {
    const onDiscardEntry = vi.fn(async (_e: DraftChangeEntry) => {});
    await renderPanel({ onDiscardEntry, canDiscardEntry: (e) => e.name === 'held_page' });
    expect(within(rowOf('Plain')).queryByTestId('draft-entry-discard')).toBeNull();
    fireEvent.click(within(rowOf('Held')).getByTestId('draft-entry-discard'));
    await waitFor(() => expect(onDiscardEntry).toHaveBeenCalledWith(expect.objectContaining({ type: 'page', name: 'held_page' })));
    await waitFor(() => expect(screen.queryByText('Held')).toBeNull());
    expect(screen.getByText('Plain')).toBeInTheDocument();
  });
  it('a refused discard keeps the row', async () => {
    const onDiscardEntry = vi.fn(async () => { throw new Error('nope'); });
    await renderPanel({ onDiscardEntry });
    fireEvent.click(within(rowOf('Held')).getByTestId('draft-entry-discard'));
    await waitFor(() => expect(onDiscardEntry).toHaveBeenCalled());
    expect(screen.getByText('Held')).toBeInTheDocument();
  });
  it('CONTROL: no host handler, no control', async () => {
    await renderPanel();
    expect(screen.queryByTestId('draft-entry-discard')).toBeNull();
  });
});
