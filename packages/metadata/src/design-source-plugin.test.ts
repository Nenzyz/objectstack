// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157, end to end through `MetadataPlugin`: the `design-codec` registry service is registered, a codec
 * registered into it is reachable through the mounted doors, the holder is resolved from the metadata
 * manager, and the doors are admin-only. Production mounts nothing (CD-AC1, CD-AC9).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IDesignCodec, IDesignCodecRegistry } from '@objectstack/spec/contracts';
import { MetadataPlugin } from './plugin.js';

afterEach(() => { vi.unstubAllEnvs(); });

function fakeApp() {
    const handlers = new Map<string, (c: any) => Promise<Response>>();
    const rec = (verb: string) => (path: string, h: (c: any) => Promise<Response>) => { handlers.set(`${verb} ${path}`, h); };
    return { handlers, get: rec('GET'), post: rec('POST'), put: rec('PUT') };
}

const codec: IDesignCodec = {
    packageId: 'fixture.pkg',
    metadataTypes: ['view'],
    typings: () => ({ files: {} }),
    locate: (_t, name) => ({ path: `src/${name}.view.ts`, text: 'export default {}', anchors: [] }),
    evaluate: () => ({ body: {} }),
    applyPatch: () => ({ text: '', applied: [], refused: [] }),
    write: () => ({ path: 'x' }),
};

async function boot(nodeEnv: string, auth: unknown) {
    vi.stubEnv('NODE_ENV', nodeEnv);
    const dir = mkdtempSync(join(tmpdir(), 'os-design-source-'));
    const file = join(dir, 'objectstack.json');
    writeFileSync(file, JSON.stringify({
        manifest: { id: 'fixture.pkg', name: 'fixture', version: '0.0.0', type: 'app', namespace: 'fx', defaultDatasource: 'memory' },
        objects: [], views: [], apps: [], flows: [],
    }), 'utf8');
    const app = fakeApp();
    const services = new Map<string, unknown>();
    const ctx: any = {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: (name: string, svc: unknown) => { services.set(name, svc); },
        trigger: vi.fn(async () => {}),
        getService: (name: string) => {
            if (name === 'http.server') return { getRawApp: () => app };
            if (name === 'auth' && auth) return auth;
            if (services.has(name)) return services.get(name);
            throw new Error(`no service '${name}'`);
        },
    };
    const plugin = new MetadataPlugin({ watch: false, config: { bootstrap: 'artifact-only' }, artifactWatch: false, artifactSource: { mode: 'local-file', path: file } });
    await plugin.init(ctx);
    await plugin.start(ctx);
    // An item the fixture package holds: the registry stamp is what `storedItemPackageId` reads.
    await (plugin as any).manager.register('view', 'v1', { name: 'v1', _packageId: 'fixture.pkg' });
    return { app, services, plugin };
}

const admin = { api: { getSession: async () => ({ user: { id: 'u1', isPlatformAdmin: true } }) } };
const member = { api: { getSession: async () => ({ user: { id: 'u2', role: 'user' } }) } };
const call = (app: ReturnType<typeof fakeApp>, verb: string, path: string, q = '') =>
    app.handlers.get(`${verb} /api/v1/dev/design-source/${path}`)!({ req: { raw: new Request(`http://localhost/api/v1/dev/design-source/${path}${q}`) } });

describe('MetadataPlugin and the design codec (ADR-0157)', () => {
    it('registers the `design-codec` registry service in init()', async () => {
        const { services } = await boot('development', admin);
        const reg = services.get('design-codec') as IDesignCodecRegistry;
        expect(typeof reg.register).toBe('function');
        expect(reg.list()).toEqual([]);
    });

    it('a codec registered by a package is reached through the doors, for an item that package holds', async () => {
        const { app, services } = await boot('development', admin);
        (services.get('design-codec') as IDesignCodecRegistry).register(codec);
        const res = await call(app, 'GET', 'source', '?type=view&name=v1');
        const body: any = await res.json();
        expect(res.status).toBe(200);
        expect(body).toMatchObject({ language: 'typescript', packageId: 'fixture.pkg', path: 'src/v1.view.ts' });
        // An item held by a package with no codec is NO_CODEC.
        await (services.get('metadata') as any).register('view', 'v2', { name: 'v2', _packageId: 'other.pkg' });
        expect(((await (await call(app, 'GET', 'source', '?type=view&name=v2')).json()) as any).code).toBe('NO_CODEC');
    });

    it('is admin-only: a signed-in member gets 403, and no auth service is anonymous: 401 (ADR-0138 D2), never open', async () => {
        const m = await boot('development', member);
        expect((await call(m.app, 'GET', 'source', '?type=view&name=v1')).status).toBe(403);
        const none = await boot('development', undefined);
        expect((await call(none.app, 'GET', 'source', '?type=view&name=v1')).status).toBe(401);
    });

    it('production mounts no design-source door at all', async () => {
        const { app } = await boot('production', admin);
        expect([...app.handlers.keys()].filter((k) => k.includes('design-source'))).toEqual([]);
    });
});
