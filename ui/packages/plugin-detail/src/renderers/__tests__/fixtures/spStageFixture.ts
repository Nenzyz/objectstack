/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0160 fixture app: `sp_fixture_deal` has a lookup `stage` to
 * `sp_fixture_stage` (`code` unique text, `name`, `is_final`, `is_won`), two
 * organizations seed the SAME stage codes under DIFFERENT record ids, and the
 * users are `alice` (may edit `stage`) and `bob` (read-only). The data source
 * stands in for the server's read door: it applies the organization wall and
 * the reader's object read grant, so a test that resolves keys through it is
 * exercising tenant- and permission-scoped reads, not a global table.
 */

import { vi } from 'vitest';

export const STAGE_OBJECT = 'sp_fixture_stage';
export const DEAL_OBJECT = 'sp_fixture_deal';

export const DEAL_SCHEMA = {
  name: DEAL_OBJECT,
  fields: {
    name: { type: 'text', label: 'Name' },
    stage: { type: 'lookup', reference: STAGE_OBJECT, label: 'Stage' },
    close_reason: { type: 'text', label: 'Close reason' },
  },
};

export const STAGE_SCHEMA = {
  name: STAGE_OBJECT,
  nameField: 'name',
  fields: {
    code: { type: 'text', unique: true },
    name: { type: 'text' },
    is_final: { type: 'boolean' },
    is_won: { type: 'boolean' },
  },
};

export type StageRow = { id: string; code: string; name: string; is_final: boolean; is_won: boolean; organization: string };

type Codes = Array<[code: string, name: string, final: boolean, won: boolean]>;

const EN: Codes = [
  ['new', 'New', false, false],
  ['qualified', 'Qualified', false, false],
  ['qualified_hold', 'Qualified (on hold)', false, false],
  ['proposal', 'Proposal', false, false],
  ['won', 'Closed won', true, true],
  ['lost', 'Closed lost', true, false],
];

const UK: Codes = [
  ['new', 'Новий', false, false],
  ['qualified', 'Кваліфікований', false, false],
  ['qualified_hold', 'Кваліфікований (пауза)', false, false],
  ['proposal', 'Пропозиція', false, false],
  ['won', 'Виграно', true, true],
  ['lost', 'Програно', true, false],
];

/** Same codes, a different id for each (`<org>:<code>`) — ids never repeat across organizations. */
export function seedStages(organization: string, names: 'en' | 'uk' = 'en'): StageRow[] {
  return (names === 'uk' ? UK : EN).map(([code, name, is_final, is_won]) => ({
    id: `${organization}:${code}`,
    code,
    name,
    is_final,
    is_won,
    organization,
  }));
}

export const idOf = (organization: string, code: string) => `${organization}:${code}`;

export interface FixtureUser {
  name: 'alice' | 'bob' | 'carol';
  /** May read `sp_fixture_stage` rows. `carol` may not. */
  canReadStages: boolean;
  /** May edit `sp_fixture_deal.stage`. Only `alice` may. */
  canEditStage: boolean;
}

export const ALICE: FixtureUser = { name: 'alice', canReadStages: true, canEditStage: true };
export const BOB: FixtureUser = { name: 'bob', canReadStages: true, canEditStage: false };
export const CAROL: FixtureUser = { name: 'carol', canReadStages: false, canEditStage: false };

const matches = (row: Record<string, unknown>, filter: unknown): boolean => {
  if (filter == null) return true;
  const f = filter as Record<string, any>;
  if (Array.isArray(f.$or)) return f.$or.some((b: unknown) => matches(row, b));
  return Object.entries(f).every(([k, cond]) => {
    if (cond && typeof cond === 'object' && Array.isArray((cond as any).$in)) return (cond as any).$in.includes(row[k]);
    return row[k] === cond;
  });
};

/**
 * One organization's, one user's view of the data. `find` reads only that
 * organization's stage rows (the wall), and refuses a user without the read
 * grant the way the server does (403).
 */
export function makeFixtureDataSource(opts: { organization: string; user: FixtureUser; stageRows?: StageRow[]; updateImpl?: (...a: any[]) => Promise<unknown> }) {
  const rows = opts.stageRows ?? seedStages(opts.organization);
  const find = vi.fn(async (object: string, params?: Record<string, unknown>) => {
    if (object !== STAGE_OBJECT) return { data: [] };
    if (!opts.user.canReadStages) throw Object.assign(new Error('Forbidden'), { status: 403, code: 'PERMISSION_DENIED' });
    const visible = rows.filter((r) => r.organization === opts.organization);
    return { data: visible.filter((r) => matches(r, params?.$filter)) };
  });
  const update = vi.fn(async (...args: any[]) => {
    if (opts.updateImpl) return opts.updateImpl(...args);
    if (!opts.user.canEditStage) throw Object.assign(new Error('Forbidden'), { status: 403, code: 'PERMISSION_DENIED' });
    return {};
  });
  const getObjectSchema = vi.fn(async (object: string) => (object === STAGE_OBJECT ? STAGE_SCHEMA : DEAL_SCHEMA));
  return { find, update, getObjectSchema };
}

/** The authored path: ONE literal, valid for every organization (it names keys, never ids). */
export const KEYED_STAGES = [
  { value: 'new', color: '#94a3b8' },
  { value: 'qualified', color: '#3b82f6' },
  { value: 'qualified_hold', alternativeOf: 'qualified', color: '#f59e0b' },
  { value: 'proposal', color: '#8b5cf6' },
  { value: 'won', terminal: 'won' as const, color: '#16a34a' },
  { value: 'lost', terminal: 'lost' as const, alternativeOf: 'won', color: '#dc2626' },
];

export const KEYED_PATH = { statusField: 'stage', stageKey: 'code', stages: KEYED_STAGES, allowStageChange: true };
