/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D8 — conditions on `record:details`, through the real renderer, the
 * shared inline-edit session and the save bar. Acceptance ids AC-C1, AC-C3
 * (save refusal), AC-C4 (section) and AC-C5 (save refusal on the object's rule).
 */
import * as React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { installRecordSecurityExplainDouble } from '@object-ui/test-support';
import { RecordDetailsRenderer } from '../record-details';
import { InlineEditSaveBar } from '../../InlineEditSaveBar';
import { FC_DEAL, fcCustomerSchema, fcDealRecord, fcDealSchema, fcPersonSchema } from '../../__tests__/fixtures/fcFixtureApp';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  installRecordSecurityExplainDouble(vi);
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const schemas: Record<string, unknown> = {
  fc_fixture_customer: fcCustomerSchema,
  fc_fixture_person: fcPersonSchema,
  [FC_DEAL]: fcDealSchema,
};

/** Drives the shared session the way the inputs do. */
function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.enter('status')}>do-enter</button>
      <button onClick={() => inline.setField('status', 'lost')}>do-status-lost</button>
      <button onClick={() => inline.setField('amount', 5)}>do-amount</button>
      <button onClick={() => inline.setField('lost_reason', 'Too expensive')}>do-reason</button>
    </>
  );
}

async function mount(props: Record<string, unknown>, record: Record<string, unknown> = fcDealRecord) {
  const update = vi.fn(async () => ({}));
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name] ?? null),
    findOne: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [] })),
    update,
  };
  const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
  const tree = (rec: Record<string, unknown>) => (
    <I18nProvider instance={instance}>
      <InlineEditProvider canEdit>
        <RecordContextProvider
          objectName={FC_DEAL}
          recordId="D1"
          data={rec}
          objectSchema={fcDealSchema as never}
          dataSource={dataSource as never}
        >
          <Harness />
          <RecordDetailsRenderer schema={props as never} />
          <InlineEditSaveBar dataSource={dataSource} objectName={FC_DEAL} recordId="D1" data={rec} refresh={vi.fn()} />
        </RecordContextProvider>
      </InlineEditProvider>
    </I18nProvider>
  );
  let result!: ReturnType<typeof render>;
  await act(async () => { result = render(tree(record)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const rerender = async (rec: Record<string, unknown>) => {
    await act(async () => { result.rerender(tree(rec)); });
  };
  return { ...result, update, rerender };
}

const lossSection = (extra: Record<string, unknown> = {}) => ({
  sections: [
    { name: 'overview', label: 'Overview', fields: ['status', 'amount', 'name'] },
    { name: 'loss', label: 'Loss details', fields: ['lost_reason', 'notes'], hideEmpty: false, ...extra },
  ],
  emptyFields: 'show',
});
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByText(name)); }); };

describe('AC-C1 (D8) — a section visibleWhen, on load and after an inline edit', () => {
  const props = lossSection({ visibleWhen: "record.status == 'lost'" });

  it('is hidden on an open deal and shown on a lost one', async () => {
    await mount(props);
    expect(screen.queryByText('Loss details')).toBeNull();
    cleanup();
    await mount(props, { ...fcDealRecord, status: 'lost' });
    expect(screen.getByText('Loss details')).toBeInTheDocument();
  });

  it('follows an inline draft of status, and the saved record afterwards', async () => {
    const m = await mount(props);
    expect(screen.queryByText('Loss details')).toBeNull();
    await click('do-enter');
    await click('do-status-lost');
    expect(await screen.findByText('Loss details')).toBeInTheDocument();
    // The object requires `lost_reason` once the deal is lost (AC-C5), so the save needs it.
    await click('do-reason');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(m.update).toHaveBeenCalled());
    await m.rerender({ ...fcDealRecord, status: 'lost' });
    expect(screen.getByText('Loss details')).toBeInTheDocument();
  });

  it('a group-less section without visibleWhen is unchanged', async () => {
    await mount(lossSection());
    expect(screen.getByText('Loss details')).toBeInTheDocument();
  });
});

describe('AC-C4 (D8) — section visibleWhen fails closed', () => {
  it('a section naming a key the record does not have is hidden', async () => {
    await mount(lossSection({ visibleWhen: "record.no_such_column == 'x'" }));
    expect(screen.queryByText('Loss details')).toBeNull();
    expect(screen.getByText('Overview')).toBeInTheDocument();
  });
});

describe('AC-C3 (D8) — an entry requiredWhen refuses the inline save before any write', () => {
  const lostStage = { ...fcDealRecord, stage: { id: 'S9', name: 'Lost', code: 'lost' } };
  const props = {
    sections: [{
      name: 'loss',
      label: 'Loss details',
      fields: ['amount', { field: 'lost_reason', requiredWhen: "record.stage.code == 'lost'" }],
    }],
    emptyFields: 'show',
  };

  it('names the field and writes nothing while it is empty; writes once it is filled', async () => {
    const m = await mount(props, lostStage);
    await click('do-enter');
    await click('do-amount');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(m.update).not.toHaveBeenCalled();
    expect(await screen.findByText(/Lost reason is required/)).toBeInTheDocument();
    await click('do-reason');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
  });

  it('on an open deal nothing is required and the save goes through', async () => {
    const m = await mount(props);
    await click('do-enter');
    await click('do-amount');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
  });
});

describe("AC-C5 (D8) — the object's own requiredWhen refuses the inline save", () => {
  const props = { sections: [{ name: 's', label: 'S', fields: ['status', 'lost_reason'] }], emptyFields: 'show' };

  it('moving the deal into the rule with the field empty is refused, naming the field', async () => {
    const m = await mount(props);
    await click('do-enter');
    await click('do-status-lost');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(m.update).not.toHaveBeenCalled();
    expect(await screen.findByText(/Lost reason is required/)).toBeInTheDocument();
  });

  it('a stored row that already violates the rule rests under it (the engine\'s transition gate)', async () => {
    const m = await mount(props, { ...fcDealRecord, status: 'lost', lost_reason: null });
    await click('do-enter');
    await click('do-amount');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
  });
});
