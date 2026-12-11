// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0 review M2] Turso's REMOTE transport is an independent
 * compiler that does not evaluate the `FolderMemberIds` leaf: every spelling
 * is refused with D3's envelope. (The local face inherits SqlDriver's compile,
 * proven by `driver-sql`'s conformance and by the local read below.)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  FOLDER_MEMBER_CONTACT_OBJECT,
  FOLDER_MEMBER_CONTACT_ROWS,
  FOLDER_MEMBER_IDS_CASES,
  FOLDER_MEMBER_IDS_MISPLACED,
  FOLDER_MEMBER_IDS_REFUSAL,
  FOLDER_MEMBER_ROWS,
  FOLDER_MEMBER_TABLE,
  lowerFilterCondition,
} from '@objectstack/spec/data';
import { TursoDriver } from './turso-driver.js';
import { makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
const T = { type: 'string' };
const CONTACT = { name: FOLDER_MEMBER_CONTACT_OBJECT, fields: { name: T, organization_id: T } };
const MEMBER = { name: FOLDER_MEMBER_TABLE, fields: { folder: T, object_name: T, record_id: T, organization_id: T } };

describe('[ADR-0159 D6] TursoDriver remote — FolderMemberIds refusal', () => {
  let driver: TursoDriver;
  let stub: LibsqlSqliteStub;
  beforeAll(async () => {
    stub = makeLibsqlSqliteStub();
    driver = new TursoDriver({ url: 'libsql://folder-member-ids.turso.io', client: stub as never });
    await driver.connect();
    expect(driver.transportMode).toBe('remote');
    for (const o of [CONTACT, MEMBER]) await driver.syncSchema(o.name, o);
    const opts = { bypassTenantAudit: true } as const;
    for (const r of FOLDER_MEMBER_CONTACT_ROWS) await driver.create(CONTACT.name, { ...r }, opts);
    for (const r of FOLDER_MEMBER_ROWS) await driver.create(MEMBER.name, { ...r }, opts);
  }, 60_000);
  afterAll(async () => { await driver?.disconnect(); stub?.close(); });

  for (const c of FOLDER_MEMBER_IDS_CASES) {
    it(`${c.name} — refused`, async () => {
      await expect(driver.find(CONTACT.name, { where: seamed(c.where()) })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
      await expect(driver.count(CONTACT.name, { where: seamed(c.where()) })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
    });
  }
  for (const m of FOLDER_MEMBER_IDS_MISPLACED) {
    it(`a leaf ${m.name} — refused`, async () => {
      await expect(driver.find(CONTACT.name, { where: seamed(m.where()) })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
    });
  }
});

describe('[ADR-0159 D6] TursoDriver local — inherits the SQL compile of the FolderMemberIds leaf', () => {
  it('lists the members of the folder, tenant-walled', async () => {
    const driver = new TursoDriver({ url: ':memory:' });
    await driver.initObjects([CONTACT, MEMBER]);
    const opts = { bypassTenantAudit: true } as const;
    for (const r of FOLDER_MEMBER_CONTACT_ROWS) await driver.create(CONTACT.name, { ...r }, opts);
    for (const r of FOLDER_MEMBER_ROWS) await driver.create(MEMBER.name, { ...r }, opts);
    const c = FOLDER_MEMBER_IDS_CASES[0]!;
    const rows = await driver.find(CONTACT.name, { where: seamed(c.where()) }, { tenantId: c.tenantId } as never);
    expect(rows.map((r: any) => String(r.id)).sort()).toEqual([...c.expected]);
    await driver.disconnect();
  });
});
