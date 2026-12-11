/**
 * ADR-0159 D2 (FF1b) — `folder=<id>` reaches the list door.
 *
 * A read that names a folder takes the adapter's raw GET (the client SDK's
 * `data.find()` has no folder option), which sends `folder=<id>` beside the
 * read's own filter, and the count read (`$top: 0`) carries it too, so the
 * footer's total is the folder's. A read that names none sends no `folder`
 * parameter at all (FF-AC12).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackAdapter } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

function makeAdapter() {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: any) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('/api/v1/discovery')) {
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { version: 'v1', routes: {} } }) } as any;
    }
    return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { object: 'account', records: [{ id: 'a1' }], total: 1 } }) } as any;
  });
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', token: 't', autoReconnect: false, fetch: fetchImpl as any });
  const dataReads = () => calls.filter((u) => u.includes('/data/account')).map((u) => new URL(u).searchParams);
  return { adapter, dataReads };
}

describe('find() — `folder` names the list door\'s folder parameter', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('sends folder=<id> with the read\'s own filter', async () => {
    const { adapter, dataReads } = makeAdapter();
    await adapter.find('account', { $top: 10, $filter: [['region', '=', 'eu']], folder: 'f_1' } as never);
    const [read] = dataReads();
    expect(read.get('folder')).toBe('f_1');
    expect(read.get('top')).toBe('10');
    expect(read.get('filter')).toContain('region');
  });

  it('sends it on the count read too', async () => {
    const { adapter, dataReads } = makeAdapter();
    await adapter.find('account', { $top: 0, folder: 'pkg:crm:account:by_type' } as never);
    expect(dataReads()[0].get('folder')).toBe('pkg:crm:account:by_type');
  });

  it('sends no folder parameter for a read that names none', async () => {
    const { adapter, dataReads } = makeAdapter();
    await adapter.find('account', { $top: 10 });
    expect(dataReads()[0].has('folder')).toBe(false);
  });
});
