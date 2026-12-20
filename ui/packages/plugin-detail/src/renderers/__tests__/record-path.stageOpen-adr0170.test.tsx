/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:path` on an `'open'` record page (ADR-0170 D5, AC-E8): the stage path
 * is a readout with a hint while a draft is held (dirty), and pressable while
 * the open card is clean. In `'session'` mode the path reads `editing`, as it
 * always did (the 28199 suite).
 *
 * The subject is imported relatively and `@object-ui/*` resolves to source
 * through the root vitest alias table, so nothing here reads a `dist/`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';

const { permsStub, perms } = vi.hoisted(() => {
  const perms: { isLoaded: boolean; writeDenied: string[] } = { isLoaded: true, writeDenied: [] };
  return {
    perms,
    permsStub: {
      get isLoaded() { return perms.isLoaded; },
      checkField: (_object: string, field: string, action: string) =>
        action === 'read' ? true : !perms.writeDenied.includes(field),
      check: () => ({ allowed: true }),
      getFieldPermissions: () => [],
      getRowFilter: () => undefined,
      getObjectApiOperations: () => undefined,
      roles: [],
      userId: null,
      systemPermissions: undefined,
      hasCapabilities: () => true,
      can: () => true,
      cannot: () => false,
    },
  };
});

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => permsStub as any };
});

import { RecordPathRenderer } from '../record-path';
// Registers `record:path` for the `SchemaRenderer` mounts below.
import '../../index';

const STAGES = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_review', label: 'In review' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined', terminal: 'lost' as const },
];

const OBJECT_SCHEMA = {
  name: 'crm_quote',
  fields: {
    status: { type: 'select', label: 'Status' },
    amount: { type: 'currency', label: 'Amount' },
  },
};

const OBJECT_SCHEMA_OPEN = OBJECT_SCHEMA;
const VERSION = '2026-10-30T12:00:00.000Z';

function Stager() {
  const inline = useInlineEdit();
  return (
    <>
      <button onClick={() => inline?.setField('amount', 5)}>stage-change</button>
      <button onClick={() => inline?.cancel()}>cancel-draft</button>
    </>
  );
}

function mountOpen(mode: 'open' | 'session' = 'open') {
  const update = vi.fn(async () => ({}));
  const r = render(
    <RecordContextProvider
      objectName="crm_quote"
      recordId="q1"
      data={{ id: 'q1', status: 'draft', amount: 1, updated_at: VERSION }}
      objectSchema={OBJECT_SCHEMA_OPEN}
      dataSource={{ update } as any}
      refresh={async () => {}}
    >
      <InlineEditProvider canEdit mode={mode} baseline={{ id: 'q1', status: 'draft', amount: 1 }}>
        <Stager />
        <RecordPathRenderer schema={{ statusField: 'status', stages: STAGES, allowStageChange: true } as never} />
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { ...r, update };
}

const desktopRow = (container: HTMLElement) => container.querySelectorAll('[role="list"]')[0] as HTMLElement;

beforeEach(() => {
  perms.isLoaded = true;
  perms.writeDenied = [];
});
afterEach(() => cleanup());

describe('record:path stage change on an open card (ADR-0170 D5)', () => {
  it('is pressable on a clean open card, with no hint', () => {
    const { container } = mountOpen();
    expect(within(desktopRow(container)).getByRole('button', { name: 'Move to In review' })).toBeInTheDocument();
    expect(container.querySelector('[data-stage-change-held]')).toBeNull();
  });

  it('is a readout with a hint while the card is dirty', () => {
    const { container } = mountOpen();
    fireEvent.click(screen.getByText('stage-change'));
    expect(within(desktopRow(container)).queryByRole('button', { name: 'Move to In review' })).toBeNull();
    const hint = container.querySelector('[data-stage-change-held]');
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toMatch(/save or cancel/i);
  });

  it('is pressable again once the draft is cancelled', () => {
    const { container } = mountOpen();
    fireEvent.click(screen.getByText('stage-change'));
    fireEvent.click(screen.getByText('cancel-draft'));
    expect(within(desktopRow(container)).getByRole('button', { name: 'Move to In review' })).toBeInTheDocument();
    expect(container.querySelector('[data-stage-change-held]')).toBeNull();
  });

  it('a press writes the status field alone and with the token', async () => {
    const { container, update } = mountOpen();
    fireEvent.click(within(desktopRow(container)).getByRole('button', { name: 'Move to In review' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect((update.mock.calls[0] as unknown[]).slice(0, 3)).toEqual(['crm_quote', 'q1', { status: 'in_review' }]);
  });

  it("in 'session' mode the readout carries no hint (unchanged)", () => {
    const { container } = mountOpen('session');
    fireEvent.click(screen.getByText('stage-change'));
    // a held session draft: the path is a readout, exactly as before, with no new hint
    expect(within(desktopRow(container)).queryByRole('button', { name: 'Move to In review' })).toBeNull();
    expect(container.querySelector('[data-stage-change-held]')).toBeNull();
  });
});
