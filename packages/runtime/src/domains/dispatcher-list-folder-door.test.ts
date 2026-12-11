// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D2] The dispatcher's `GET /data/:object` does not serve `folder=`:
 * it refuses the parameter by name (`501 NOT_IMPLEMENTED`) rather than reading
 * it as a filter on a field named `folder`, and a request without it reaches
 * the protocol exactly as before (FF-AC12).
 */
import { describe, it, expect, vi } from 'vitest';
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';

function boot() {
  const protocol = { findData: vi.fn(async (r: any) => ({ object: r.object, records: [] })) };
  const services: Record<string, unknown> = { protocol, objectql: { registry: { getObject: () => ({ name: 'task', fields: { id: { type: 'text' } } }) } } };
  const get = (n: string) => services[n] ?? null;
  const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
  const dispatcher = new HttpDispatcher(kernel);
  (dispatcher as any).timedResolveExecutionContext = async () => ({ userId: 'u1', isSystem: false, systemPermissions: [] });
  return { dispatcher, protocol };
}

const get = async (d: HttpDispatcher, query: Record<string, unknown>) => {
  const res = await d.dispatch('GET', '/data/task', undefined, query, { request: { headers: {} } } as any);
  return { status: res.response?.status ?? (res.handled ? 200 : 0), body: res.response?.body };
};

describe('[ADR-0159 D2] folder= on the dispatcher /data door', () => {
  it('refuses the parameter by name, 501 NOT_IMPLEMENTED, and never reads', async () => {
    const { dispatcher, protocol } = boot();
    const answer = await get(dispatcher, { folder: 'f1' });
    expect(answer.status).toBe(501);
    expect(answer.body?.error?.code).toBe('NOT_IMPLEMENTED');
    expect(answer.body?.error?.message).toContain("'folder'");
    expect(protocol.findData).not.toHaveBeenCalled();
  });

  it('a request with no folder reaches the protocol exactly as sent', async () => {
    const { dispatcher, protocol } = boot();
    expect((await get(dispatcher, { status: 'open' })).status).toBe(200);
    expect(protocol.findData).toHaveBeenCalledTimes(1);
    expect((protocol.findData.mock.calls[0] as any)[0].query).toEqual({ status: 'open' });
  });
});
