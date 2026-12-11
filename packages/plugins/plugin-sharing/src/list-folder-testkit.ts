// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared harness of the list-folder tests (ADR-0159): a real ObjectQL on an
 * in-memory SQLite driver, the sharing and rule services, the folder grant
 * materialiser, and the fixture app's two objects (`ff_fixture_account`,
 * `ff_fixture_lead`) with the fixture users the ADR names: alice (owner), bob
 * (same team as alice), carol (another business unit), dave (position
 * `supervisor`), and an admin. Generic: no consuming-package name appears.
 */
import { ObjectQL } from '@objectstack/objectql';
import { RECYCLE_BIN_ENTRY_FIELDS, RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { ListFolderGrantService } from './list-folder-grants.js';
import { bindListFolderHooks, buildListFolderGuard } from './list-folder-hooks.js';
import { buildSharingMiddleware } from './sharing-plugin.js';
import { buildFolderMemberPurgeWatcher } from './list-folder-member-cascade.js';

export const ORG = 'org_a';
export const OTHER_ORG = 'org_b';
export const SYSTEM = { isSystem: true, positions: [], permissions: [] } as unknown as ExecutionContext;

const text = (name: string) => ({ type: 'text', name, label: name });
const bool = (name: string) => ({ type: 'boolean', name, label: name });
const json = (name: string) => ({ type: 'json', name, label: name });
const id = { ...text('id'), primary: true };

const common = { organization_id: text('organization_id') };

export const FIXTURE_TABLES: Array<[string, Record<string, unknown>, Record<string, unknown>?]> = [
  ['ff_fixture_account', { id, name: text('name'), type: text('type'), region: text('region'), lead_count: { type: 'number', name: 'lead_count', label: 'lead_count' }, owner_id: text('owner_id'), ...common }, { sharingModel: 'public_read_write' }],
  ['ff_fixture_lead', { id, name: text('name'), account: { type: 'lookup', name: 'account', label: 'account', reference: 'ff_fixture_account' }, owner_id: text('owner_id'), ...common }, { sharingModel: 'public_read_write' }],
  ['sys_list_folder', { id, owner_id: text('owner_id'), object_name: text('object_name'), label: text('label'), description: text('description'), parent: text('parent'), kind: text('kind'), filter: json('filter'), view_config: json('view_config'), ...common }, { isSystem: true, sharingModel: 'private' }],
  ['sys_list_folder_grant', { id, folder: text('folder'), owner_id: text('owner_id'), principal_type: text('principal_type'), principal: text('principal'), access: text('access'), ...common }, { isSystem: true }],
  ['sys_list_folder_member', { id, folder: text('folder'), owner_id: text('owner_id'), object_name: text('object_name'), record_id: text('record_id'), ...common }, { isSystem: true }],
  // The engine's recycle bin: an ordinary delete of a business record writes an entry here, and a restore reads it back.
  [RECYCLE_BIN_OBJECT, { ...(RECYCLE_BIN_ENTRY_FIELDS as unknown as Record<string, unknown>), ...common }, { isSystem: true }],
  ['sys_list_folder_override', { id, folder: text('folder'), hidden: bool('hidden'), label_override: text('label_override'), ...common }, { isSystem: true }],
  ['sys_record_share', { id, object_name: text('object_name'), record_id: text('record_id'), recipient_type: text('recipient_type'), recipient_id: text('recipient_id'), access_level: text('access_level'), source: text('source'), source_id: text('source_id'), reason: text('reason'), granted_by: text('granted_by'), ...common }, { isSystem: true }],
  ['sys_sharing_rule', { id, name: text('name'), label: text('label'), description: text('description'), object_name: text('object_name'), criteria_json: text('criteria_json'), recipient_type: text('recipient_type'), recipient_id: text('recipient_id'), access_level: text('access_level'), active: bool('active'), managed_by: text('managed_by'), customized: bool('customized'), ...common }, { isSystem: true }],
  ['sys_user_position', { id, user_id: text('user_id'), position: text('position'), valid_from: text('valid_from'), valid_until: text('valid_until'), reason: text('reason'), ...common }, { isSystem: true }],
  ['sys_member', { id, user_id: text('user_id'), role: text('role'), ...common }, { isSystem: true }],
  ['sys_team_member', { id, team_id: text('team_id'), user_id: text('user_id'), ...common }, { isSystem: true }],
  ['sys_business_unit', { id, name: text('name'), parent_business_unit_id: text('parent_business_unit_id'), active: bool('active'), ...common }, { isSystem: true }],
  ['sys_business_unit_member', { id, business_unit_id: text('business_unit_id'), user_id: text('user_id'), is_primary: bool('is_primary'), ...common }, { isSystem: true }],
  ['sys_user_preference', { id, user_id: text('user_id'), key: text('key'), value: json('value'), ...common }, { isSystem: true }],
];

export const member = (userId: string, extra: Record<string, unknown> = {}): ExecutionContext =>
  ({ userId, tenantId: ORG, positions: [], permissions: [], ...extra }) as unknown as ExecutionContext;

export interface FolderHarness {
  driver: SqlDriver;
  ql: ObjectQL;
  sharing: SharingService;
  rules: SharingRuleService;
  grants: ListFolderGrantService;
  close(): Promise<void>;
  /** Enforcing: sharing middleware + the folder guard + the row hooks, as the plugin binds them. */
  enforce(declared?: { declared(id: string): { object: string } | undefined }): void;
  /** One row of `object` read as the system, or undefined. */
  row(object: string, id: string): Promise<any | undefined>;
  /** Insert a row straight into the driver (no hooks), stamped with ORG. */
  raw(object: string, row: Record<string, unknown>): Promise<void>;
  /** `userId:access_level` of every `list_folder` share on `folder`, sorted. */
  sharesOn(folder: string): Promise<string[]>;
  /** The folder ids `userId`'s own read path admits. */
  readableFolders(userId: string): Promise<string[]>;
}

/** Boot the fixture: alice, bob, carol, dave, admin; two teams, two units, a position. */
export async function bootFolderHarness(tables = FIXTURE_TABLES): Promise<FolderHarness> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  for (const [name, fields, extra] of tables) ql.registerObject({ name, label: name, fields, ...(extra ?? {}) } as never);
  await driver.initObjects(tables.map(([name, fields]) => ({ name, fields }) as never));

  // The declared unique index of `sys_list_folder_member` (one membership per record, per organization): initObjects takes fields only.
  await driver.execute('create unique index ff_list_folder_member_unique on sys_list_folder_member (organization_id, folder, object_name, record_id)');
  const raw = async (object: string, row: Record<string, unknown>) => {
    await driver.create(object, { organization_id: ORG, ...row } as never);
  };
  // Teams: alice and bob are in team_sales; carol in team_ops.
  await raw('sys_team_member', { id: 'tm_alice', team_id: 'team_sales', user_id: 'alice' });
  await raw('sys_team_member', { id: 'tm_bob', team_id: 'team_sales', user_id: 'bob' });
  await raw('sys_team_member', { id: 'tm_carol', team_id: 'team_ops', user_id: 'carol' });
  // Units: root > field > west; carol is in west, dave in root.
  await raw('sys_business_unit', { id: 'bu_root', name: 'Root', parent_business_unit_id: null, active: true });
  await raw('sys_business_unit', { id: 'bu_field', name: 'Field', parent_business_unit_id: 'bu_root', active: true });
  await raw('sys_business_unit', { id: 'bu_west', name: 'West', parent_business_unit_id: 'bu_field', active: true });
  await raw('sys_business_unit_member', { id: 'bum_carol', business_unit_id: 'bu_west', user_id: 'carol', is_primary: true });
  await raw('sys_business_unit_member', { id: 'bum_alice', business_unit_id: 'bu_root', user_id: 'alice', is_primary: true });
  await raw('sys_business_unit_member', { id: 'bum_bob', business_unit_id: 'bu_root', user_id: 'bob', is_primary: true });
  await raw('sys_business_unit_member', { id: 'bum_dave', business_unit_id: 'bu_root', user_id: 'dave', is_primary: true });
  // dave holds the supervisor position.
  await raw('sys_user_position', { id: 'up_dave', user_id: 'dave', position: 'supervisor' });

  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  const grants = new ListFolderGrantService({ engine: ql as never, sharing: sharing as never, expander: rules });

  const sharesOn = async (folder: string): Promise<string[]> => {
    const rows = (await driver.find('sys_record_share', {} as never)) as any[];
    return rows
      .filter((r) => r.source === 'list_folder' && r.record_id === folder)
      .map((r) => `${r.recipient_id}:${r.access_level}`)
      .sort();
  };
  const readableFolders = async (userId: string): Promise<string[]> => {
    const filter = await sharing.buildReadFilter('sys_list_folder', member(userId));
    const rows = (await ql.find('sys_list_folder', { where: (filter ?? {}) as any, context: SYSTEM } as never)) as any[];
    return rows.map((r) => String(r.id)).sort();
  };
  const enforce: FolderHarness['enforce'] = (declared) => {
    ql.registerMiddleware(buildSharingMiddleware(sharing) as never, { object: '*' });
    (sharing as any).byIdWriteGateInstalled = true;
    ql.registerMiddleware(buildListFolderGuard(ql as never) as never, { object: '*' });
    ql.registerMiddleware(buildFolderMemberPurgeWatcher(ql as never) as never, { object: '*' });
    bindListFolderHooks(ql as never, { getSchema: (n) => (ql as any).getSchema?.(n) ?? (ql as any)._registry?.getObject?.(n), grants, ...(declared ? { declared } : {}) });
  };
  const row = async (object: string, rid: string) => {
    const rows = (await ql.find(object, { where: { id: rid }, limit: 1, context: SYSTEM } as never)) as any[];
    return rows[0];
  };
  return { driver, ql, sharing, rules, grants, raw, sharesOn, readableFolders, enforce, row, close: async () => { await driver.disconnect?.(); } };
}
