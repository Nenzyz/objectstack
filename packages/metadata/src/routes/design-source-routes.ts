// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dev-only design-source doors (ADR-0157, F-CD2): the REST face of a package's design codec.
 *
 *   GET  /api/v1/dev/design-source/typings?package=   — the codec's `.d.ts` files
 *   GET  /api/v1/dev/design-source/source?type=&name= — the source file that declares the item
 *   POST /api/v1/dev/design-source/evaluate           — { type, name, text } → body | diagnostics
 *   POST /api/v1/dev/design-source/apply              — { type, name, before, after, baseText } → text after the edit
 *   PUT  /api/v1/dev/design-source/write              — { type, name, text, baseText } → the file written
 *
 * `baseText` is the source text the caller last read (`source`'s `text`). `apply` and `write` refuse 409
 * `STALE_SOURCE` when the file is no longer that text (an edit in an IDE), so a Studio write never silently
 * overwrites a concurrent source edit. Every door also refuses a cross-origin or non-JSON request (CSRF).
 *
 * ## Gate and posture
 *
 * Mounted by `registerMetadataHmrRoutes` behind the same `isDevMetadataEndpointEnabled` gate: nothing is
 * mounted, and `null` is returned, under any posture but an explicit `NODE_ENV=development`. The gate is
 * the FIRST statement, ahead of every side effect.
 *
 * These doors read and WRITE the project's source, and they sit on the host's raw app handle, outside the
 * REST auth seam. So each door asks `deps.authorize` first and answers 401 / 403 before it reads a
 * parameter. `authorize` is injected by the plugin (it knows the auth service); a missing auth service is
 * a refusal, never an open door.
 *
 * ## The item's holder
 *
 * A codec is keyed by the package that HOLDS the item. `deps.resolveHolder(type, name)` names it; an item
 * nobody holds, or whose holder registered no codec for the type, or that its codec does not locate,
 * answers the named refusal `NO_CODEC` (404), and Studio behaves as it always did.
 *
 * Everything codec-specific (what an anchor is, what a refusal kind means) passes through opaquely.
 */

import type { IDesignCodec, IDesignCodecRegistry } from '@objectstack/spec/contracts';
import { isDevMetadataEndpointEnabled } from './hmr-routes.js';

export type DesignSourceAuthorization = 'ok' | 'unauthenticated' | 'forbidden';

export interface DesignSourceDeps {
    /** The `design-codec` registry, read per request (a codec may register after the doors mount). */
    registry: () => IDesignCodecRegistry | undefined;
    /** The id of the package that holds `type/name`, if any. */
    resolveHolder: (type: string, name: string) => Promise<string | undefined>;
    /** Is this caller a platform admin? Anything but `'ok'` refuses the request. */
    authorize: (request: Request) => Promise<DesignSourceAuthorization>;
}

export interface DesignSourceOptions {
    /** Injectable for tests; defaults to `process.env`. */
    env?: Record<string, string | undefined>;
}

/** Handle returned when the doors are mounted. */
export interface DesignSourceHandle {
    readonly routes: readonly string[];
}

type Json = Record<string, unknown>;

const json = (status: number, body: Json): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const fail = (status: number, code: string, message: string): Response => json(status, { ok: false, code, message, error: { code, message } });
const stale = (path: string): Response =>
    fail(409, 'STALE_SOURCE', `${path} changed since the editor read it; nothing was written`);
const noCodec = (what: string): Response => fail(404, 'NO_CODEC', `${what} has no design codec`);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Refuse a request a browser made on behalf of another origin, and a body that is not JSON (a `text/plain`
 * POST is a CORS "simple request": no preflight). Requests with no `Origin` (curl, the CLI) pass; the admin
 * check already ran for them.
 */
function crossSiteRefusal(request: Request): Response | null {
    const site = request.headers.get('sec-fetch-site');
    if (site === 'cross-site') return fail(403, 'CROSS_ORIGIN', 'cross-site requests to the design-source doors are refused');
    const origin = request.headers.get('origin');
    if (origin && origin !== 'null') {
        let own: string;
        let theirs: string;
        try {
            own = new URL(request.url).host;
            theirs = new URL(origin).host;
        } catch {
            return fail(403, 'CROSS_ORIGIN', 'unreadable Origin');
        }
        if (own !== theirs) return fail(403, 'CROSS_ORIGIN', 'the Origin is not this server');
    } else if (origin === 'null') {
        return fail(403, 'CROSS_ORIGIN', 'an opaque Origin is refused');
    }
    if (request.method === 'POST' || request.method === 'PUT') {
        const type = request.headers.get('content-type') ?? '';
        if (!/^application\/json\b/i.test(type)) return fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'the body must be application/json');
    }
    return null;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
    try {
        const body: unknown = await request.json();
        return isRecord(body) ? body : null;
    } catch {
        return null;
    }
}

/**
 * Mount the five doors on the host app handle, or mount NOTHING and return `null` when this process is
 * not running an explicit development posture.
 */
export function registerDesignSourceRoutes(
    app: any,
    deps: DesignSourceDeps,
    options: DesignSourceOptions = {},
): DesignSourceHandle | null {
    if (!isDevMetadataEndpointEnabled(options.env ?? process.env)) return null;

    /** Admin check, then the handler; a throw becomes `CODEC_ERROR`. */
    const guarded = (handler: (request: Request, url: URL) => Promise<Response>) => async (c: any): Promise<Response> => {
        const request: Request = c.req.raw;
        let verdict: DesignSourceAuthorization;
        try { verdict = await deps.authorize(request); } catch { verdict = 'forbidden'; }
        if (verdict === 'unauthenticated') return fail(401, 'UNAUTHENTICATED', 'sign in as an administrator');
        if (verdict !== 'ok') return fail(403, 'FORBIDDEN', 'the design-source doors are for platform administrators');
        // CSRF. The session cookie is the credential, and `evaluate` runs code while `write` writes source, so a
        // page on another origin (another localhost port is the same SITE for SameSite) must not reach them.
        const refusal = crossSiteRefusal(request);
        if (refusal) return refusal;
        try {
            return await handler(request, new URL(request.url));
        } catch (e: any) {
            return fail(500, 'CODEC_ERROR', e?.message ?? 'the design codec failed');
        }
    };

    /** The codec for `type/name`, or the refusal to answer. */
    const codecFor = async (type: string, name: string): Promise<IDesignCodec | Response> => {
        const registry = deps.registry();
        if (!registry) return noCodec(`${type} '${name}'`);
        const holder = await deps.resolveHolder(type, name);
        const codec = holder ? registry.resolve(holder, type) : undefined;
        return codec ?? noCodec(`${type} '${name}'`);
    };

    app.get('/api/v1/dev/design-source/typings', guarded(async (_request, url) => {
        const pkg = url.searchParams.get('package');
        if (!nonEmpty(pkg)) return fail(400, 'BAD_REQUEST', '`package` is required');
        const codec = deps.registry()?.forPackage(pkg);
        if (!codec) return noCodec(`package '${pkg}'`);
        const typings = await codec.typings();
        return json(200, { ok: true, files: typings.files });
    }));

    app.get('/api/v1/dev/design-source/source', guarded(async (_request, url) => {
        const type = url.searchParams.get('type');
        const name = url.searchParams.get('name');
        if (!nonEmpty(type) || !nonEmpty(name)) return fail(400, 'BAD_REQUEST', '`type` and `name` are required');
        const codec = await codecFor(type, name);
        if (codec instanceof Response) return codec;
        const location = await codec.locate(type, name);
        if (!location) return noCodec(`${type} '${name}'`);
        return json(200, { ok: true, language: 'typescript', packageId: codec.packageId, path: location.path, text: location.text, anchors: location.anchors });
    }));

    app.post('/api/v1/dev/design-source/evaluate', guarded(async (request) => {
        const body = await readBody(request);
        if (!body || !nonEmpty(body.type) || !nonEmpty(body.name) || typeof body.text !== 'string') {
            return fail(400, 'BAD_REQUEST', '`type`, `name` and `text` are required');
        }
        const codec = await codecFor(body.type, body.name);
        if (codec instanceof Response) return codec;
        // A codec evaluates only an item it locates (ADR-0157: no name reaches it that it did not resolve).
        if (!(await codec.locate(body.type, body.name))) return noCodec(`${body.type} '${body.name}'`);
        const result = await codec.evaluate(body.type, body.name, body.text);
        return 'diagnostics' in result
            ? json(200, { ok: false, diagnostics: result.diagnostics })
            : json(200, { ok: true, body: result.body });
    }));

    app.post('/api/v1/dev/design-source/apply', guarded(async (request) => {
        const body = await readBody(request);
        if (!body || !nonEmpty(body.type) || !nonEmpty(body.name) || !('before' in body) || !('after' in body)) {
            return fail(400, 'BAD_REQUEST', '`type`, `name`, `before` and `after` are required');
        }
        const codec = await codecFor(body.type, body.name);
        if (codec instanceof Response) return codec;
        const location = await codec.locate(body.type, body.name);
        if (!location) return noCodec(`${body.type} '${body.name}'`);
        if (typeof body.baseText !== 'string') return fail(400, 'BAD_REQUEST', '`baseText` (the source text the editor last read) is required');
        if (location.text !== body.baseText) return stale(location.path);
        const result = await codec.applyPatch(body.type, body.name, body.before, body.after);
        return json(200, { ok: true, path: location.path, text: result.text, applied: result.applied, refused: result.refused });
    }));

    app.put('/api/v1/dev/design-source/write', guarded(async (request) => {
        const body = await readBody(request);
        if (!body || !nonEmpty(body.type) || !nonEmpty(body.name) || typeof body.text !== 'string') {
            return fail(400, 'BAD_REQUEST', '`type`, `name` and `text` are required');
        }
        const codec = await codecFor(body.type, body.name);
        if (codec instanceof Response) return codec;
        if (typeof body.baseText !== 'string') return fail(400, 'BAD_REQUEST', '`baseText` (the source text the editor last read) is required');
        // `write` addresses only the file `locate` returns, and only if it is still the file the editor read.
        const location = await codec.locate(body.type, body.name);
        if (!location) return noCodec(`${body.type} '${body.name}'`);
        if (location.text !== body.baseText) return stale(location.path);
        const written = await codec.write(body.type, body.name, body.text);
        return json(200, { ok: true, path: written.path });
    }));

    return {
        routes: [
            'GET /api/v1/dev/design-source/typings',
            'GET /api/v1/dev/design-source/source',
            'POST /api/v1/dev/design-source/evaluate',
            'POST /api/v1/dev/design-source/apply',
            'PUT /api/v1/dev/design-source/write',
        ],
    };
}
