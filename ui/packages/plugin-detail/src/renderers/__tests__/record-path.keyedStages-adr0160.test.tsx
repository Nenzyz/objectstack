/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0160 S1 — `record:path` over a lookup (`stageKey`). One path literal
 * names keys; the fixture's two organizations hold the same codes under
 * different ids, and every test resolves through a data source that applies
 * the organization wall and the reader's grants (see `fixtures/spStageFixture`).
 * AC-P1 … AC-P9 of Packet SP-FORK1; AC-P9 (a select path is unchanged) is
 * every other `record-path.*.test.tsx` in this folder, run alongside.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider } from '@object-ui/react';

const { permsStub, perms } = vi.hoisted(() => {
  const perms: { writeDenied: string[] } = { writeDenied: [] };
  return {
    perms,
    permsStub: {
      isLoaded: true,
      checkField: (_o: string, field: string, action: string) => (action === 'read' ? true : !perms.writeDenied.includes(field)),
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
import {
  ALICE, BOB, CAROL, DEAL_OBJECT, DEAL_SCHEMA, KEYED_PATH, STAGE_OBJECT, idOf, makeFixtureDataSource, seedStages,
  type FixtureUser,
} from './fixtures/spStageFixture';

const VERSION = '2026-12-13T09:00:00.000Z';

interface Mount {
  org?: string;
  user?: FixtureUser;
  /** The stored stage: a code of `org`, a raw id, or an expanded reference. */
  stage?: unknown;
  schema?: Record<string, unknown>;
  language?: string;
  names?: 'en' | 'uk';
  dataSource?: ReturnType<typeof makeFixtureDataSource>;
  blocks?: number;
}

function mount(o: Mount = {}) {
  const org = o.org ?? 'org1';
  const user = o.user ?? ALICE;
  perms.writeDenied = user.canEditStage ? [] : ['stage'];
  const dataSource = o.dataSource ?? makeFixtureDataSource({ organization: org, user, stageRows: seedStages(org, o.names ?? 'en') });
  const refresh = vi.fn(async () => {});
  const schema = o.schema ?? KEYED_PATH;
  const tree = (
    <RecordContextProvider
      objectName={DEAL_OBJECT}
      recordId="d1"
      data={{ id: 'd1', stage: o.stage === undefined ? idOf(org, 'new') : o.stage, updated_at: VERSION }}
      objectSchema={DEAL_SCHEMA}
      dataSource={dataSource as any}
      refresh={refresh}
    >
      <InlineEditProvider canEdit={user.canEditStage}>
        {Array.from({ length: o.blocks ?? 1 }, (_, i) => <RecordPathRenderer key={i} schema={schema as never} />)}
      </InlineEditProvider>
    </RecordContextProvider>
  );
  const r = render(
    o.language
      ? <I18nProvider config={{ defaultLanguage: o.language, detectBrowserLanguage: false }}>{tree}</I18nProvider>
      : tree,
  );
  return { ...r, dataSource, refresh };
}

const desktopRow = (c: HTMLElement) => (Array.from(c.querySelectorAll('[role="list"]')) as HTMLElement[])[0];
const stagesIn = (c: HTMLElement) => within(desktopRow(c)).getAllByRole('listitem');
const labels = (c: HTMLElement) => stagesIn(c).map((li) => li.textContent?.replace(/[✓✗]/g, '').trim());
const ready = async (c: HTMLElement) => { await waitFor(() => expect(desktopRow(c)).toBeTruthy()); };

beforeEach(() => { perms.writeDenied = []; });
afterEach(() => cleanup());

describe('AC-P1 — authored order, the referenced records\' names, en and uk', () => {
  it('en: the slots in authored order, named by the stage records; the on-hold alternative has no slot', async () => {
    const { container } = mount();
    await ready(container);
    expect(labels(container)).toEqual(['New', 'Qualified', 'Proposal', 'Closed won', 'Closed lost']);
  });

  it('uk: the names are the stage records\' own; the state words come from the uk pack', async () => {
    const { container } = mount({ language: 'uk', names: 'uk', stage: idOf('org1', 'qualified') });
    await ready(container);
    expect(labels(container)).toEqual(['Новий', 'Кваліфікований', 'Пропозиція', 'Виграно', 'Програно']);
    const items = stagesIn(container);
    expect(items[1].getAttribute('aria-label')).toMatch(/^Кваліфікований, /);
    expect(items[1]).toHaveAttribute('data-stage-state', 'current');
    expect(items[0].getAttribute('aria-label')).not.toMatch(/completed|current stage/);
  });

  it('one read for the page: keys $in plus the current id, in one $or', async () => {
    const { dataSource, container } = mount();
    await ready(container);
    expect(dataSource.find).toHaveBeenCalledTimes(1);
    const [object, params] = dataSource.find.mock.calls[0] as [string, any];
    expect(object).toBe(STAGE_OBJECT);
    expect(params.$filter).toEqual({
      $or: [
        { code: { $in: ['new', 'qualified', 'qualified_hold', 'proposal', 'won', 'lost'] } },
        { id: idOf('org1', 'new') },
      ],
    });
  });

  it('two blocks of one page asking the same thing share one read', async () => {
    const { dataSource, container } = mount({ blocks: 2 });
    await waitFor(() => expect(container.querySelectorAll('[role="list"]').length).toBeGreaterThan(1));
    expect(dataSource.find).toHaveBeenCalledTimes(1);
  });
});

describe('AC-P2 — the current stage by id, raw or expanded', () => {
  it.each([
    ['raw id', idOf('org1', 'proposal')],
    ['expanded { id, name }', { id: idOf('org1', 'proposal'), name: 'Proposal' }],
  ])('%s: earlier stages completed, this one current, later ones upcoming', async (_n, stage) => {
    const { container } = mount({ stage });
    await ready(container);
    const state = stagesIn(container).map((li) => li.getAttribute('data-stage-state'));
    expect(state).toEqual(['completed', 'completed', 'current', 'upcoming', 'upcoming']);
    expect(stagesIn(container)[2]).toHaveAttribute('aria-current', 'step');
  });
});

describe('AC-P3 — won terminus, lost group, alternatives', () => {
  it('won is the forward terminus; the lost alternative of the won stage is in the separated group', async () => {
    const { container } = mount();
    await ready(container);
    const [won] = within(desktopRow(container)).getAllByRole('listitem').filter((li) => li.getAttribute('data-stage-terminal') === 'won');
    const [lost] = within(desktopRow(container)).getAllByRole('listitem').filter((li) => li.getAttribute('data-stage-terminal') === 'lost');
    expect(won.textContent).toContain('Closed won');
    expect(lost.textContent).toContain('Closed lost');
    expect(won.parentElement).not.toBe(lost.parentElement);
    expect(lost.parentElement!.className).toContain('border-l');
  });

  it('a non-terminal alternative: not drawn until current, then it takes its parent\'s slot, label and color', async () => {
    const { container } = mount({ stage: idOf('org1', 'qualified_hold') });
    await ready(container);
    const items = stagesIn(container);
    expect(items).toHaveLength(5);
    expect(items[1].textContent).toContain('Qualified (on hold)');
    expect(items[1]).toHaveAttribute('data-stage-state', 'current');
    expect(items[0]).toHaveAttribute('data-stage-state', 'completed');
    const rail = items[1].querySelector('[data-stage-rail]') as HTMLElement;
    expect(rail.style.backgroundColor).toBe('#f59e0b');
  });
});

describe('AC-P4 — color paints the indicator, state does not need it', () => {
  it('the rail carries the stage color; the accessible name and state attribute are the same as without color', async () => {
    const withColor = mount({ stage: idOf('org1', 'qualified') });
    await ready(withColor.container);
    const a = stagesIn(withColor.container)[1];
    expect((a.querySelector('[data-stage-rail]') as HTMLElement).style.backgroundColor).toBe('#3b82f6');
    const nameWith = a.getAttribute('aria-label');
    cleanup();
    const bare = mount({
      stage: idOf('org1', 'qualified'),
      schema: { ...KEYED_PATH, stages: KEYED_PATH.stages.map(({ color: _c, ...rest }) => rest) },
    });
    await ready(bare.container);
    const b = stagesIn(bare.container)[1];
    expect((b.querySelector('[data-stage-rail]') as HTMLElement).style.backgroundColor).toBe('');
    expect(b.getAttribute('aria-label')).toBe(nameWith);
    expect(b).toHaveAttribute('data-stage-state', 'current');
  });
});

describe('AC-P5 — alice moves the stage by id; bob reads', () => {
  it('alice: press → confirm → the record\'s stage holds that stage\'s ID', async () => {
    const { container, dataSource, refresh } = mount({ user: ALICE });
    await ready(container);
    fireEvent.click(within(desktopRow(container)).getByRole('button', { name: 'Move to Proposal' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update).toHaveBeenCalledWith(DEAL_OBJECT, 'd1', { stage: idOf('org1', 'proposal') }, { ifMatch: VERSION });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('bob: a read-only rail — no stage is a button, and nothing is written', async () => {
    const { container, dataSource } = mount({ user: BOB });
    await ready(container);
    expect(within(desktopRow(container)).queryAllByRole('button')).toHaveLength(0);
    expect(labels(container)).toHaveLength(5);
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('a hook refusal is shown in place', async () => {
    const refusal = Object.assign(new Error('VALIDATION_FAILED'), {
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'stage', code: 'hook', message: 'A lost deal needs a close reason.' }],
    });
    const dataSource = makeFixtureDataSource({ organization: 'org1', user: ALICE, updateImpl: async () => { throw refusal; } });
    const { container } = mount({ dataSource });
    await ready(container);
    fireEvent.click(within(desktopRow(container)).getByRole('button', { name: 'Move to Closed lost' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Move' }));
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveTextContent('A lost deal needs a close reason.');
  });

  it('a slot with an alternative offers the choice inside the confirmation, parent preselected', async () => {
    const { container, dataSource } = mount();
    await ready(container);
    fireEvent.click(within(desktopRow(container)).getByRole('button', { name: 'Move to Qualified' }));
    const dialog = await screen.findByRole('alertdialog');
    const radios = within(dialog).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.parentElement!.textContent)).toEqual(['Qualified', 'Qualified (on hold)']);
    expect(radios[0].checked).toBe(true);
    fireEvent.click(radios[1]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith(DEAL_OBJECT, 'd1', { stage: idOf('org1', 'qualified_hold') }, { ifMatch: VERSION }));
  });
});

describe('AC-P6 — a record outside the set', () => {
  it('shows the stage\'s name as current in its own slot after the forward stages, marked, completing nothing', async () => {
    const path = { ...KEYED_PATH, stages: KEYED_PATH.stages.filter((s) => s.value !== 'proposal') };
    const { container } = mount({ schema: path, stage: idOf('org1', 'proposal') });
    await ready(container);
    const items = stagesIn(container);
    const outside = items.find((li) => li.hasAttribute('data-stage-outside'))!;
    expect(outside).toBeTruthy();
    expect(outside.textContent).toContain('Proposal');
    expect(outside).toHaveAttribute('data-stage-state', 'current');
    expect(outside.getAttribute('aria-label')).toBe('Proposal, current stage, outside this path');
    expect(outside).toHaveTextContent('Outside this path');
    // after the forward stages (new, qualified, won), before the lost group
    expect(items.indexOf(outside)).toBe(3);
    expect(items.filter((li) => li.getAttribute('data-stage-state') === 'completed')).toHaveLength(0);
  });
});

describe('AC-P7 — a second organization, the same metadata', () => {
  it('renders and writes with that organization\'s ids', async () => {
    const orgA = mount({ org: 'orgA', stage: idOf('orgA', 'new') });
    await ready(orgA.container);
    cleanup();
    const orgB = mount({ org: 'orgB', stage: idOf('orgB', 'new') });
    await ready(orgB.container);
    expect(labels(orgB.container)).toEqual(['New', 'Qualified', 'Proposal', 'Closed won', 'Closed lost']);
    fireEvent.click(within(desktopRow(orgB.container)).getByRole('button', { name: 'Move to Closed won' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(orgB.dataSource.update).toHaveBeenCalledTimes(1));
    const written = orgB.dataSource.update.mock.calls[0][2] as { stage: string };
    expect(written.stage).toBe('orgB:won');
    expect(written.stage).not.toBe(idOf('orgA', 'won'));
    // the wall: the read never saw the other organization's rows
    const rowsSeen = await orgB.dataSource.find.mock.results[0].value as { data: Array<{ organization: string }> };
    expect(new Set(rowsSeen.data.map((r) => r.organization))).toEqual(new Set(['orgB']));
  });
});

describe('AC-P8 — a key with no record in this organization', () => {
  const schema = { ...KEYED_PATH, stages: [...KEYED_PATH.stages.slice(0, 2), { value: 'discovery' }, ...KEYED_PATH.stages.slice(3)] };

  it('is drawn disabled with the reason, and is never written', async () => {
    const { container, dataSource } = mount({ schema });
    await ready(container);
    const missing = stagesIn(container).find((li) => li.hasAttribute('data-stage-missing'))!;
    expect(missing).toHaveAttribute('aria-disabled', 'true');
    expect(missing.getAttribute('aria-label')).toBe('discovery, stage not configured');
    const button = within(missing).getByRole('button');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('the rest of the path still works', async () => {
    const { container } = mount({ schema });
    await ready(container);
    expect(within(desktopRow(container)).getByRole('button', { name: 'Move to Proposal' })).toBeEnabled();
  });
});

describe('the read is the reader\'s own', () => {
  it('a reader refused the stage object gets the placeholder with the reason, never a guessed rail', async () => {
    const { container } = mount({ user: CAROL });
    await waitFor(() => expect(container).toHaveTextContent('Stages could not be read'));
    expect(container.querySelectorAll('[role="listitem"]')).toHaveLength(0);
  });

  it('a lookup path without stageKey names the missing key', async () => {
    const { container } = mount({ schema: { statusField: 'stage' } });
    expect(container).toHaveTextContent('is a lookup; set `stageKey` to the referenced object\'s key field');
  });
});
