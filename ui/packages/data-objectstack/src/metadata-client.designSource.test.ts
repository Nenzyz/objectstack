/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0157 (F-CD2 client half, F-CD4): the dev-only design-source doors and the dev event stream, as the
 * designer's HTTP client sees them.
 *
 *   CD-AC1  an item without a codec reads as "no source" (the pane stays absent) ... "source"
 *   CD-AC5  evaluate / apply / write wire shapes .................................... "evaluate", "apply", "write"
 *   CD-AC8  the stream: `reload`, `metadata-change` and `ready` (a reconnect after the restart) reach the listener ..... "subscribeDevEvents"
 */

import { describe, it, expect, vi } from 'vitest';
import { MetadataClient } from './metadata-client';

function client(answer: (url: string, init?: RequestInit) => Response, extra: Record<string, unknown> = {}) {
  const seen: { url: string; method?: string; body?: unknown }[] = [];
  const c = new MetadataClient({
    baseUrl: 'http://localhost:3000',
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer(url, init);
    }) as unknown as typeof fetch,
    ...extra,
  });
  return { c, seen };
}
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const refuse = (status: number, code: string) => new Response(JSON.stringify({ ok: false, code, message: code }), { status, headers: { 'content-type': 'application/json' } });

describe('design-source client', () => {
  it('source: answers the file for a codec-held item, and drops the scope of an environment base', async () => {
    const { c, seen } = client(() => ok({ ok: true, language: 'typescript', path: 'src/p.ts', text: 'x', packageId: 'p', anchors: [] }));
    const r = await c.designSource('page', 'a b');
    expect(r).toMatchObject({ path: 'src/p.ts', text: 'x', packageId: 'p' });
    expect(seen[0].url).toBe('http://localhost:3000/api/v1/dev/design-source/source?type=page&name=a%20b');
    const scoped = client(() => ok({ ok: true, language: 'typescript', path: 'p', text: '', packageId: 'p', anchors: [] }), { environmentId: 'env1' });
    await scoped.c.designSource('page', 'x');
    expect(scoped.seen[0].url).toBe('http://localhost:3000/api/v1/dev/design-source/source?type=page&name=x');
  });
  it.each([[404, 'NO_CODEC'], [403, 'FORBIDDEN'], [401, 'UNAUTHENTICATED']])('source: %i %s reads as no source (the pane stays absent)', async (status, code) => {
    expect(await client(() => refuse(status, code)).c.designSource('page', 'x')).toBeNull();
  });
  it('source: the door not being there (production, 404 with no body) reads as no source', async () => {
    expect(await client(() => new Response('Not Found', { status: 404 })).c.designSource('page', 'x')).toBeNull();
  });
  it('source: a network failure reads as no source', async () => {
    const c = new MetadataClient({ baseUrl: 'http://localhost:3000', fetch: (async () => { throw new TypeError('network'); }) as unknown as typeof fetch });
    expect(await c.designSource('page', 'x')).toBeNull();
  });

  it('typings', async () => {
    const { c, seen } = client(() => ok({ ok: true, files: { 'file:///a.d.ts': 'declare const a: 1;' } }));
    expect(await c.designTypings('pkg.a')).toEqual({ 'file:///a.d.ts': 'declare const a: 1;' });
    expect(seen[0].url).toBe('http://localhost:3000/api/v1/dev/design-source/typings?package=pkg.a');
    expect(await client(() => refuse(404, 'NO_CODEC')).c.designTypings('x')).toEqual({});
  });

  it('evaluate: a body, or diagnostics', async () => {
    const good = client(() => ok({ ok: true, body: { a: 1 } }));
    expect(await good.c.designEvaluate('page', 'p', 'text')).toEqual({ ok: true, body: { a: 1 } });
    expect(good.seen[0]).toMatchObject({ method: 'POST', url: 'http://localhost:3000/api/v1/dev/design-source/evaluate', body: { type: 'page', name: 'p', text: 'text' } });
    const diag = [{ message: 'bad', start: 1, end: 2, line: 1, column: 2 }];
    expect(await client(() => ok({ ok: false, diagnostics: diag })).c.designEvaluate('page', 'p', 't')).toEqual({ ok: false, diagnostics: diag });
  });

  it('apply: the text after the edit, with applied and refused', async () => {
    const answer = { ok: true, path: 'src/p.ts', text: 't2', applied: ['x'], refused: [{ kind: 'computed', reason: 'r', path: 'src/p.ts', line: 3 }] };
    const { c, seen } = client(() => ok(answer));
    expect(await c.designApply('page', 'p', { a: 1 }, { a: 2 }, 'BASE')).toEqual({ path: 'src/p.ts', text: 't2', applied: ['x'], refused: answer.refused });
    expect(seen[0]).toMatchObject({ method: 'POST', body: { type: 'page', name: 'p', before: { a: 1 }, after: { a: 2 }, baseText: 'BASE' } });
  });

  it('write: PUT, answers the path; a refusal throws', async () => {
    const { c, seen } = client(() => ok({ ok: true, path: 'src/p.ts' }));
    expect(await c.designWrite('page', 'p', 'T', 'BASE')).toEqual({ path: 'src/p.ts' });
    expect(seen[0]).toMatchObject({ method: 'PUT', url: 'http://localhost:3000/api/v1/dev/design-source/write', body: { type: 'page', name: 'p', text: 'T', baseText: 'BASE' } });
    await expect(client(() => refuse(500, 'CODEC_ERROR')).c.designWrite('page', 'p', 'T', 'BASE')).rejects.toThrow(/CODEC_ERROR/);
    // F2: a stale base is a 409 the caller can tell apart.
    await expect(client(() => refuse(409, 'STALE_SOURCE')).c.designWrite('page', 'p', 'T', 'OLD')).rejects.toMatchObject({ status: 409, code: 'STALE_SOURCE' });
  });
});

class FakeEventSource {
  static last: FakeEventSource | undefined;
  closed = false;
  handlers = new Map<string, (e: { data: string }) => void>();
  constructor(public url: string) { FakeEventSource.last = this; }
  addEventListener(name: string, h: (e: { data: string }) => void) { this.handlers.set(name, h); }
  emit(name: string, data: unknown) { this.handlers.get(name)?.({ data: JSON.stringify(data) }); }
  close() { this.closed = true; }
}

describe('subscribeDevEvents (CD-AC8, F-CD4)', () => {
  const mk = () => new MetadataClient({ baseUrl: 'http://localhost:3000', environmentId: 'e1', eventSource: FakeEventSource as unknown as typeof EventSource });

  it('opens the dev stream (never environment-scoped) and delivers reload and metadata-change frames', () => {
    const seen: unknown[] = [];
    mk().subscribeDevEvents((e) => seen.push(e));
    const es = FakeEventSource.last!;
    expect(es.url).toBe('http://localhost:3000/api/v1/dev/metadata-events');
    es.emit('reload', { kind: 'reload', reason: 'artifact-file-changed', timestamp: 1 });
    es.emit('metadata-change', { kind: 'metadata-change', type: 'changed', metadataType: 'page', name: 'p', timestamp: 2 });
    es.emit('ready', { types: [], timestamp: 3 });
    expect(seen).toEqual([
      { kind: 'reload', reason: 'artifact-file-changed', timestamp: 1 },
      { kind: 'metadata-change', type: 'changed', metadataType: 'page', name: 'p', timestamp: 2 },
      { kind: 'ready', timestamp: 3 },
    ]);
  });
  it('ignores a frame that is not JSON, and unsubscribes by closing the stream', () => {
    const seen: unknown[] = [];
    const off = mk().subscribeDevEvents((e) => seen.push(e));
    const es = FakeEventSource.last!;
    es.handlers.get('reload')!({ data: 'not json' });
    expect(seen).toEqual([]);
    off();
    expect(es.closed).toBe(true);
  });
  it('is a no-op where there is no EventSource', () => {
    const c = new MetadataClient({ baseUrl: 'http://localhost:3000' });
    const g = globalThis as { EventSource?: unknown };
    const saved = g.EventSource; delete g.EventSource;
    try { expect(typeof c.subscribeDevEvents(() => undefined)).toBe('function'); } finally { if (saved) g.EventSource = saved; }
  });
});
