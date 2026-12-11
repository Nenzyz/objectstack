// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, FF1c0 review M2] An OData `$filter` has no tenant-walled
 * semi-join, so `driver-odata` refuses every `FolderMemberIds` spelling with
 * D3's envelope before anything is sent (the recorded service sees no request).
 */
import { describe, it, expect } from 'vitest';
import { FOLDER_MEMBER_IDS_CASES, FOLDER_MEMBER_IDS_MISPLACED, FOLDER_MEMBER_IDS_REFUSAL } from '@objectstack/spec/data';
import { parseODataDriverConfig } from './config.js';
import { ODataDriver } from './odata-driver.js';
import { METADATA_EXCHANGE, SERVICE_ROOT, recordedService } from './__fixtures__/recorded-service.js';

const PERSON = { name: 'trip_person', external: { remoteName: 'People', columnMap: { UserName: 'user_name' } } };

function driver() {
  const service = recordedService([METADATA_EXCHANGE]);
  const d = new ODataDriver(parseODataDriverConfig({ name: 'trippin', serviceRoot: SERVICE_ROOT, pageSize: 2 }), { fetch: service.fetch });
  d.registerExternalObject(PERSON);
  return { d, requests: service.requests };
}

describe('[ADR-0159 D6] driver-odata — FolderMemberIds refusal', () => {
  const cases = [
    ...FOLDER_MEMBER_IDS_CASES.map((c) => ({ name: c.name, where: c.where })),
    ...FOLDER_MEMBER_IDS_MISPLACED.map((m) => ({ name: `a leaf ${m.name}`, where: m.where })),
  ];
  for (const c of cases) {
    it(`${c.name} — find refused, nothing sent`, async () => {
      const { d, requests } = driver();
      await expect(d.find('trip_person', { where: c.where() as never })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
      expect(requests.filter((r) => r.url !== '$metadata')).toEqual([]);
    });
  }
  it('count refuses the same way', async () => {
    const { d } = driver();
    await expect(d.count('trip_person', { where: FOLDER_MEMBER_IDS_CASES[0]!.where() as never })).rejects.toMatchObject(FOLDER_MEMBER_IDS_REFUSAL);
  });
});
