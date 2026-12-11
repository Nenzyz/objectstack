// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dev-only design-source doors (ADR-0157, F-CD2), driven against a FIXTURE codec: a toy helper
 * vocabulary (`row(name, [fields])`) with no connection to any real package.
 *
 * Acceptance-criteria map (this file covers the server half; the pane and the client are in `ui/`):
 *   CD-AC1  dev doors, NO_CODEC, production 404 ........ "source", "NO_CODEC", "production posture"
 *   CD-AC2  typings ..................................... "typings"
 *   CD-AC4  canvas edit -> text (server half) ........... "apply"
 *   CD-AC5  pane edit -> evaluate/write (server half) ... "evaluate", "write"
 *   CD-AC6  refusal named with kind and path:line ....... "apply" (refused)
 *   CD-AC7  diagnostics, nothing written ................ "evaluate" (diagnostics)
 *   CD-AC9  production: nothing mounted ................. "production posture"
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { IDesignCodec } from '@objectstack/spec/contracts';
import { createDesignCodecRegistry } from '../design-codec-registry.js';
import { registerDesignSourceRoutes } from './design-source-routes.js';

const BASE = 'http://localhost/api/v1/dev/design-source';

function fakeApp() {
  const mounted: string[] = [];
  const handlers = new Map<string, (c: any) => Promise<Response>>();
  const rec = (verb: string) => (path: string, h: (c: any) => Promise<Response>) => { mounted.push(`${verb} ${path}`); handlers.set(`${verb} ${path}`, h); };
  return { mounted, handlers, get: rec('GET'), post: rec('POST'), put: rec('PUT') };
}

/** A toy file store: `row('a', ['x','y'])` lines are the "source". */
function fixtureCodec(files: Map<string, string>): IDesignCodec & { writes: string[] } {
  const writes: string[] = [];
  return {
    packageId: 'fixture.pkg',
    metadataTypes: ['page'],
    writes,
    typings: () => ({ files: { 'file:///toy.d.ts': 'export declare function row(name: string, fields: string[]): unknown;' } }),
    locate: (_t, name) => (files.has(name) ? { path: `src/${name}.page.ts`, text: files.get(name)!, anchors: [{ id: 'a', kind: 'row', line: 1 }] } : null),
    evaluate: (_t, _n, text) =>
      text.includes('!!') ? { diagnostics: [{ message: "Unexpected token '!!'", start: text.indexOf('!!'), end: text.indexOf('!!') + 2, line: 1, column: text.indexOf('!!') + 1 }] } : { body: { rows: [...text.matchAll(/row\('(\w+)'/g)].map((m) => m[1]) } },
    applyPatch: (_t, name, _before: any, after: any) => {
      if (after?.computed) return { text: files.get(name)!, applied: [], refused: [{ kind: 'computed', reason: 'rows are built by .map', path: `src/${name}.page.ts`, line: 4 }] };
      return { text: `row('${after.rows[0]}', [])`, applied: ['rename row'], refused: [] };
    },
    write: (_t, name, text) => { writes.push(text); files.set(name, text); return { path: `src/${name}.page.ts` }; },
  };
}

function setup(opts: { auth?: 'ok' | 'unauthenticated' | 'forbidden'; env?: string; holders?: Record<string, string> } = {}) {
  const files = new Map([['p1', "row('a', ['x'])"]]);
  const codec = fixtureCodec(files);
  const registry = createDesignCodecRegistry();
  registry.register(codec);
  const app = fakeApp();
  const door = registerDesignSourceRoutes(app, {
    registry: () => registry,
    resolveHolder: async (_t, name) => (opts.holders ?? { p1: 'fixture.pkg', p2: 'other.pkg' })[name],
    authorize: async () => opts.auth ?? 'ok',
  }, { env: { NODE_ENV: opts.env ?? 'development' } });
  const call = async (verb: string, path: string, init?: { query?: string; body?: unknown; headers?: Record<string, string> }) => {
    const h = app.handlers.get(`${verb} /api/v1/dev/design-source/${path}`);
    if (!h) throw new Error(`not mounted: ${verb} ${path}`);
    const raw = new Request(`${BASE}/${path}${init?.query ?? ''}`, { method: verb, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) }, ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
    const res = await h({ req: { raw } });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { app, door, files, codec, call };
}

describe('design-source doors: production posture (CD-AC1, CD-AC9)', () => {
  it.each(['production', 'test', '', 'staging'])('NODE_ENV=%j mounts nothing and returns null', (env) => {
    const s = setup({ env });
    expect(s.door).toBeNull();
    expect(s.app.mounted).toEqual([]);
  });
  it('unset NODE_ENV is production', () => {
    const app = fakeApp();
    expect(registerDesignSourceRoutes(app, { registry: () => undefined, resolveHolder: async () => undefined, authorize: async () => 'ok' }, { env: {} })).toBeNull();
    expect(app.mounted).toEqual([]);
  });
  it('NODE_ENV=development mounts the five doors', () => {
    const s = setup();
    expect(s.door).not.toBeNull();
    expect([...s.app.mounted].sort()).toEqual([
      'GET /api/v1/dev/design-source/source',
      'GET /api/v1/dev/design-source/typings',
      'POST /api/v1/dev/design-source/apply',
      'POST /api/v1/dev/design-source/evaluate',
      'PUT /api/v1/dev/design-source/write',
    ]);
  });
});

describe('design-source doors: admin only', () => {
  it.each([['unauthenticated', 401], ['forbidden', 403]] as const)('%s answers %i on every door and touches nothing', async (auth, status) => {
    const s = setup({ auth });
    for (const [verb, path, query, body] of [['GET', 'typings', '?package=fixture.pkg'], ['GET', 'source', '?type=page&name=p1'], ['POST', 'evaluate', '', { type: 'page', name: 'p1', text: 'x' }], ['POST', 'apply', '', { type: 'page', name: 'p1', before: {}, after: {}, baseText: 'x' }], ['PUT', 'write', '', { type: 'page', name: 'p1', text: 'x', baseText: 'x' }]] as const) {
      const r = await s.call(verb, path, { query, body });
      expect(r.status, `${verb} ${path}`).toBe(status);
    }
    expect(s.codec.writes).toEqual([]);
  });
});

describe('anonymous requests (ADR-0138 D2): 401 with an error envelope, auth before every other check', () => {
  it('every door answers 401 { error } and serves nothing, whatever the method, Origin or content type', async () => {
    const s = setup({ auth: 'unauthenticated' });
    const hostile = { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' };
    for (const [verb, path] of [['GET', 'typings'], ['GET', 'source'], ['POST', 'evaluate'], ['POST', 'apply'], ['PUT', 'write']] as const) {
      for (const headers of [undefined, hostile]) {
        const r = await s.call(verb, path, { body: verb === 'GET' ? undefined : {}, headers });
        expect(r.status, `${verb} ${path}`).toBe(401);
        expect(r.json.error, `${verb} ${path} envelope`).toMatchObject({ code: 'UNAUTHENTICATED' });
        expect(r.json.success).not.toBe(true);
        expect('data' in r.json).toBe(false);
      }
    }
  });
});

describe('source (CD-AC1)', () => {
  it('answers the file of an item whose holder registered a codec', async () => {
    const r = await setup().call('GET', 'source', { query: '?type=page&name=p1' });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ language: 'typescript', path: 'src/p1.page.ts', text: "row('a', ['x'])", packageId: 'fixture.pkg' });
    expect(r.json.anchors).toHaveLength(1);
  });
  it('NO_CODEC for an item whose holder has no codec', async () => {
    const r = await setup().call('GET', 'source', { query: '?type=page&name=p2' });
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ code: 'NO_CODEC' });
  });
  it('NO_CODEC for an item nobody holds, for a type the codec does not serve, and when the codec does not locate it', async () => {
    const s = setup({ holders: { p1: 'fixture.pkg', p3: 'fixture.pkg' } });
    expect((await s.call('GET', 'source', { query: '?type=page&name=ghost' })).json.code).toBe('NO_CODEC');
    expect((await s.call('GET', 'source', { query: '?type=view&name=p1' })).json.code).toBe('NO_CODEC');
    expect((await s.call('GET', 'source', { query: '?type=page&name=p3' })).json.code).toBe('NO_CODEC');
  });
  it('NO_CODEC when no registry service exists', async () => {
    const app = fakeApp();
    registerDesignSourceRoutes(app, { registry: () => undefined, resolveHolder: async () => 'fixture.pkg', authorize: async () => 'ok' }, { env: { NODE_ENV: 'development' } });
    const res = await app.handlers.get('GET /api/v1/dev/design-source/source')!({ req: { raw: new Request(`${BASE}/source?type=page&name=p1`) } });
    expect((await res.json() as any).code).toBe('NO_CODEC');
  });
  it('400 BAD_REQUEST without type and name', async () => {
    const r = await setup().call('GET', 'source', { query: '?type=page' });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('BAD_REQUEST');
  });
});

describe('typings (CD-AC2)', () => {
  it('returns the declared .d.ts files for the package', async () => {
    const r = await setup().call('GET', 'typings', { query: '?package=fixture.pkg' });
    expect(r.status).toBe(200);
    expect(r.json.files['file:///toy.d.ts']).toContain('declare function row');
  });
  it('NO_CODEC for a package without a codec', async () => {
    const r = await setup().call('GET', 'typings', { query: '?package=other.pkg' });
    expect(r.status).toBe(404);
    expect(r.json.code).toBe('NO_CODEC');
  });
});

describe('evaluate (CD-AC5, CD-AC7)', () => {
  it('answers the body the text produces', async () => {
    const r = await setup().call('POST', 'evaluate', { body: { type: 'page', name: 'p1', text: "row('b', [])" } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, body: { rows: ['b'] } });
  });
  it('answers diagnostics with ranges for a bad text, and writes nothing', async () => {
    const s = setup();
    const r = await s.call('POST', 'evaluate', { body: { type: 'page', name: 'p1', text: "row('b' !!" } });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(false);
    expect(r.json.diagnostics[0]).toMatchObject({ message: expect.stringContaining('!!'), start: 8, end: 10, line: 1 });
    expect(s.codec.writes).toEqual([]);
    expect(s.files.get('p1')).toBe("row('a', ['x'])");
  });
  it('NO_CODEC for an item without one', async () => {
    const r = await setup().call('POST', 'evaluate', { body: { type: 'page', name: 'p2', text: '' } });
    expect(r.json.code).toBe('NO_CODEC');
  });
});

describe('apply (CD-AC4, CD-AC6)', () => {
  it('answers the text after the edit and does not write the file', async () => {
    const s = setup();
    const r = await s.call('POST', 'apply', { body: { type: 'page', name: 'p1', before: { rows: ['a'] }, after: { rows: ['z'] }, baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ text: "row('z', [])", applied: ['rename row'], refused: [], path: 'src/p1.page.ts' });
    expect(s.codec.writes).toEqual([]);
  });
  it('names a refusal with kind, reason and path:line; the text is unchanged', async () => {
    const s = setup();
    const r = await s.call('POST', 'apply', { body: { type: 'page', name: 'p1', before: {}, after: { computed: true }, baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(200);
    expect(r.json.refused).toEqual([{ kind: 'computed', reason: 'rows are built by .map', path: 'src/p1.page.ts', line: 4 }]);
    expect(r.json.text).toBe("row('a', ['x'])");
  });
  it('400 without before/after', async () => {
    const r = await setup().call('POST', 'apply', { body: { type: 'page', name: 'p1' } });
    expect(r.status).toBe(400);
  });
});

describe('write (CD-AC5)', () => {
  it('writes the text through the codec and answers the path', async () => {
    const s = setup();
    const r = await s.call('PUT', 'write', { body: { type: 'page', name: 'p1', text: "row('q', [])", baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, path: "src/p1.page.ts" });
    expect(s.files.get('p1')).toBe("row('q', [])");
  });
  it('writes nothing for an item without a codec', async () => {
    const s = setup();
    const r = await s.call('PUT', 'write', { body: { type: 'page', name: 'p2', text: 'x', baseText: '' } });
    expect(r.json.code).toBe('NO_CODEC');
    expect(s.codec.writes).toEqual([]);
  });
  it('a throwing codec answers 500 CODEC_ERROR', async () => {
    const s = setup();
    s.codec.write = () => { throw new Error('disk full'); };
    const r = await s.call('PUT', 'write', { body: { type: 'page', name: 'p1', text: 'x', baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(500);
    expect(r.json).toMatchObject({ code: 'CODEC_ERROR', message: expect.stringContaining('disk full') });
  });
});

describe('write and apply refuse a stale base (F2, review CD2)', () => {
  it('write: the file changed since the pane read it -> 409 STALE_SOURCE, nothing written', async () => {
    const s = setup();
    s.files.set('p1', "row('a', ['IDE EDIT'])"); // an edit outside Studio
    const r = await s.call('PUT', 'write', { body: { type: 'page', name: 'p1', text: "row('q', [])", baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ ok: false, code: 'STALE_SOURCE' });
    expect(s.codec.writes).toEqual([]);
    expect(s.files.get('p1')).toBe("row('a', ['IDE EDIT'])");
  });
  it('write: the base is required', async () => {
    const r = await setup().call('PUT', 'write', { body: { type: 'page', name: 'p1', text: 'x' } });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('BAD_REQUEST');
  });
  it('apply: a stale base is refused before the codec splices', async () => {
    const s = setup();
    s.files.set('p1', "row('a', ['IDE EDIT'])");
    const r = await s.call('POST', 'apply', { body: { type: 'page', name: 'p1', before: {}, after: { rows: ['z'] }, baseText: "row('a', ['x'])" } });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('STALE_SOURCE');
  });
});

describe('write and evaluate only address what the codec locates (F8)', () => {
  it('a traversal-shaped name that the codec does not locate reaches neither evaluate nor write', async () => {
    const s = setup({ holders: { '../../x': 'fixture.pkg', p1: 'fixture.pkg' } });
    const w = await s.call('PUT', 'write', { body: { type: 'page', name: '../../x', text: 'pwn', baseText: '' } });
    expect(w.json.code).toBe('NO_CODEC');
    expect(s.codec.writes).toEqual([]);
    const e = await s.call('POST', 'evaluate', { body: { type: 'page', name: '../../x', text: 'x' } });
    expect(e.json.code).toBe('NO_CODEC');
  });
});

describe('cross-site calls are refused (F3, CSRF)', () => {
  const body = { type: 'page', name: 'p1', text: "row('q', [])", baseText: "row('a', ['x'])" };
  it('a POST/PUT that is not application/json is refused 415 (no simple cross-site request)', async () => {
    const s = setup();
    const r = await s.call('PUT', 'write', { body, headers: { 'content-type': 'text/plain' } });
    expect(r.status).toBe(415);
    expect((await s.call('POST', 'evaluate', { body: { type: 'page', name: 'p1', text: 'x' }, headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect(s.codec.writes).toEqual([]);
  });
  it('an Origin that is not the request\'s own is refused 403 on every door', async () => {
    const s = setup();
    for (const [verb, path, query, b] of [['GET', 'typings', '?package=fixture.pkg'], ['GET', 'source', '?type=page&name=p1'], ['POST', 'evaluate', '', { type: 'page', name: 'p1', text: 'x' }], ['PUT', 'write', '', body]] as const) {
      const r = await s.call(verb, path, { query, body: b, headers: { origin: 'http://localhost:9999' } });
      expect(r.status, `${verb} ${path}`).toBe(403);
      expect(r.json.code).toBe('CROSS_ORIGIN');
    }
    expect((await s.call('GET', 'source', { query: '?type=page&name=p1', headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect(s.codec.writes).toEqual([]);
  });
  it('the same origin is admitted', async () => {
    const s = setup();
    expect((await s.call('GET', 'source', { query: '?type=page&name=p1', headers: { origin: 'http://localhost' } })).status).toBe(200);
  });
});

afterEach(() => vi.unstubAllEnvs());
