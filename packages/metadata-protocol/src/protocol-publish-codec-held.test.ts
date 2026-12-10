// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
/**
 * ADR-0157 D1: in development, a draft whose item is held by a registered design codec is never published.
 * The file is the sink; a published overlay would silently shadow the source. The two publish doors refuse
 * with the named error CODEC_HELD, and nothing is published by the request:
 *
 *  - `publishMetaItem` (Setup's item page, any API client) refuses the one item;
 *  - `publishPackageDrafts` (the package / App-level publish) refuses the WHOLE request, held items and
 *    the rest alike: it is already all-or-nothing, and silently skipping would publish a package without the
 *    items its author edited. The refused response names the held item; every other draft stays pending.
 *
 * In production nothing changes. The harness is the faithful stub engine of
 * `protocol-publish-drafts-all-or-nothing.test.ts`, copied rather than imported.
 */

import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { codecHolderCandidates } from './protocol-codec-held.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
    [k: string]: unknown;
}

// Overlay rows are keyed by (type, name, org, state, package_id) — the ADR-0048 key.
function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
}

function matchesWhere(r: Record<string, unknown>, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (k === '$and') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.every((c) => matchesWhere(r, c))) return false;
            continue;
        }
        // Equality and the two combinators above are all this double implements:
        // anything else is refused rather than read as a field name or a value.
        if (k.startsWith('$')) throw new Error(`this engine double does not implement the '${k}' combinator`);
        if (v !== null && typeof v === 'object') {
            throw new Error(`this engine double does not implement operator objects (field '${k}')`);
        }
        if (v === undefined) continue;
        if (r[k] !== v) return false;
    }
    return true;
}

const PKG = 'app.nyd2';
/** The customization pair of the holder package `app.holder` (ADR-0146). */
const PAIR = 'app.holder.custom';

type TransactionMode = 'degrading' | 'rollingBack';

/**
 * @param mode `degrading` — ObjectQL over a default driver that declares no
 *   transactions (the remote Turso transport): `transaction()` runs the
 *   callback with no rollback, and refuses `require: true` before it.
 *   `rollingBack` — a SQL runtime: the outermost `transaction()` snapshots the
 *   tables and restores them when the callback throws; a nested call joins.
 */
function makeEngine(mode: TransactionMode) {
    const rows = new Map<string, Row>();
    const tables: Record<string, Array<Record<string, unknown>>> = {
        sys_metadata_history: [],
        sys_metadata_audit: [],
        sys_metadata_commit: [],
    };
    let nextId = 0;
    let depth = 0;

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        if (w.package_id !== undefined) {
            const k = keyOf(w);
            const r = rows.get(k);
            return r && matchesWhere(r, w) ? { key: k, row: r } : null;
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const driver = mode === 'degrading'
        ? { name: 'turso', beginTransaction: async () => ({}), supports: { transactionsUnsupported: true } }
        : { name: 'sql', beginTransaction: async () => ({}), supports: { transactionsUnsupported: false } };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (tables[table]) return tables[table].find((h) => matchesWhere(h, opts.where)) ?? null;
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where?: Record<string, unknown>; limit?: number } = {}) {
            const where = opts.where ?? {};
            const hits: Array<Record<string, unknown>> = tables[table]
                ? tables[table].filter((h) => matchesWhere(h, where))
                : Array.from(rows.values()).filter((r) => matchesWhere(r, where));
            // The caller's bound, after the filter, by presence.
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (tables[table]) {
                const h = { id: `${table}_${nextId}`, ...data };
                tables[table].push(h);
                return { id: h.id };
            }
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(opts.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(
            cb: (ctx: any, info: { owned: boolean }) => Promise<T>,
            base?: unknown,
            opts?: { require?: boolean },
        ): Promise<T> {
            if (mode === 'degrading') {
                // `ObjectQL.transaction()` over a driver whose declaration says
                // it has no transactions (engine-transactions-section.ts).
                if (opts?.require === true) {
                    throw Object.assign(new Error("Datasource 'turso' cannot open a transaction"), {
                        code: 'ERR_TRANSACTION_UNSUPPORTED',
                    });
                }
                return cb(base, { owned: false });
            }
            if (depth > 0) return cb(base, { owned: false });
            const snapRows = new Map(Array.from(rows, ([k, r]) => [k, { ...r }]));
            const snapTables = Object.fromEntries(Object.entries(tables).map(([t, list]) => [t, list.map((h) => ({ ...h }))]));
            depth += 1;
            try {
                return await cb(base, { owned: true });
            } catch (e) {
                rows.clear();
                for (const [k, r] of snapRows) rows.set(k, r);
                for (const [t, list] of Object.entries(snapTables)) tables[t] = list;
                throw e;
            } finally {
                depth -= 1;
            }
        },
        // The driver registry `engineCanRollBack` (`@objectstack/core`) asks.
        getDefaultDriverName: () => driver.name,
        getDriverByName: (name: string) => (name === driver.name ? driver : undefined),
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            listItems: () => [],
            // The app list read folds nav contributions in; this registry has none.
            applyNavContributions: (app: unknown) => app,
            // The package the drafts are bound to is INSTALLED, and its
            // manifest declares no namespace and no dependencies.
            getPackage: (id: string) => (id === PAIR ? { manifest: { id, dependencies: { 'app.holder': '*' } } } : id === PKG || id === 'app.holder' ? { manifest: { id } } : undefined),
        },
    };
    const active = () => Array.from(rows.values()).filter((r) => r.state === 'active' && r.package_id === PKG);
    const drafts = () => Array.from(rows.values()).filter((r) => r.state === 'draft' && r.package_id === PKG);
    return { engine, rows, tables, active, drafts };
}

/** A fixture codec registry: the `design-codec` service's `resolve`, for one package and its types. */
/** `heldNames`: the items the codec's source files declare (`locate` answers non-null for exactly these). */
const registryFor = (packageId: string, types: string[], heldNames: string[]) => {
    const codec = {
        packageId,
        metadataTypes: types,
        locate: async (type: string, name: string) => (types.includes(type) && heldNames.includes(name) ? { path: `src/${name}.ts`, text: '', anchors: [] } : null),
    };
    return {
        resolve: (pkg: string, type: string) => (pkg === packageId && types.includes(type) ? codec : undefined),
        forPackage: (pkg: string) => (pkg === packageId ? codec : undefined),
        list: () => [codec],
        register: () => () => undefined,
    };
};

async function stage(opts: { codec?: boolean; unheldApp?: boolean; heldNames?: string[] } = { codec: true }) {
    const h = makeEngine('rollingBack');
    const protocol = new ObjectStackProtocolImplementation(h.engine);
    if (opts.codec !== false) {
        const reg = registryFor(PKG, ['app'], opts.heldNames ?? ['held_app']);
        (protocol as any).getServicesRegistry = () => new Map<string, unknown>([['design-codec', reg]]);
    }
    await (protocol as any).saveMetaItem({ type: 'app', name: 'held_app', item: { name: 'held_app', label: 'Held' }, packageId: PKG, mode: 'draft' });
    // An app made in Studio in the same package: same type, but no source file declares it, so the codec does not hold it.
    if (opts.unheldApp) await (protocol as any).saveMetaItem({ type: 'app', name: 'new_app', item: { name: 'new_app', label: 'New' }, packageId: PKG, mode: 'draft' });
    await (protocol as any).saveMetaItem({ type: 'dashboard', name: 'plain_dash', item: { name: 'plain_dash', label: 'Plain', widgets: [] }, packageId: PKG, mode: 'draft' });
    return { ...h, protocol };
}
const names = (rows: Array<{ type: string; name: string }>) => rows.map((r) => `${r.type}/${r.name}`).sort();

describe('CODEC_HELD: the publish doors in development (ADR-0157 D1)', () => {
    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'development');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

    it('publishMetaItem refuses a held item with CODEC_HELD and publishes nothing', async () => {
        const h = await stage();
        await expect(h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PKG } as any)).rejects.toMatchObject({ code: 'CODEC_HELD', status: 409 });
        expect(h.active()).toEqual([]);
        expect(names(h.drafts())).toEqual(['app/held_app', 'dashboard/plain_dash']);
    });

    it('publishMetaItem still publishes an item the codec does not hold (another type of the same package)', async () => {
        const h = await stage();
        const res = await h.protocol.publishMetaItem({ type: 'dashboard', name: 'plain_dash', packageId: PKG } as any);
        expect(res.success).toBe(true);
        expect(names(h.active())).toEqual(['dashboard/plain_dash']);
    });

    it('publishPackageDrafts refuses the WHOLE request when one draft is held: nothing is published, every draft stays pending', async () => {
        const h = await stage();
        const res = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0, published: [] });
        expect(res.failed.find((f: any) => f.name === 'held_app')).toMatchObject({ type: 'app', code: 'CODEC_HELD' });
        expect(h.active()).toEqual([]);
        expect(names(h.drafts())).toEqual(['app/held_app', 'dashboard/plain_dash']);
        expect(h.tables.sys_metadata_commit).toEqual([]);
    });

    it('a package with no registered codec publishes as before', async () => {
        const h = await stage({ codec: false });
        const res = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
        expect(names(h.active())).toEqual(['app/held_app', 'dashboard/plain_dash']);
    });
});

describe('CODEC_HELD decides per ITEM, as the doors do: locate() non-null (re-review R1)', () => {
    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'development');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

    it('a Studio-made item of the same type in a codec package publishes normally (per item)', async () => {
        const h = await stage({ unheldApp: true });
        const res = await h.protocol.publishMetaItem({ type: 'app', name: 'new_app', packageId: PKG } as any);
        expect(res.success).toBe(true);
        expect(names(h.active())).toEqual(['app/new_app']);
        // The held sibling, same package and type, is still refused.
        await expect(h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PKG } as any)).rejects.toMatchObject({ code: 'CODEC_HELD' });
    });

    it('a package publish whose drafts are all unheld publishes (a registered codec is not enough)', async () => {
        const h = await stage({ unheldApp: true, heldNames: [] });
        const res = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(res).toMatchObject({ success: true, publishedCount: 3 });
        expect(names(h.active())).toEqual(['app/held_app', 'app/new_app', 'dashboard/plain_dash']);
    });

    it('a package publish is refused only because it contains a draft that IS held, and names that one', async () => {
        const h = await stage({ unheldApp: true });
        const res = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        expect(res.failed.find((f: any) => f.code === 'CODEC_HELD')).toMatchObject({ type: 'app', name: 'held_app' });
        expect(res.failed.some((f: any) => f.code === 'CODEC_HELD' && f.name === 'new_app')).toBe(false);
        expect(h.active()).toEqual([]);
        expect(names(h.drafts())).toEqual(['app/held_app', 'app/new_app', 'dashboard/plain_dash']);
    });

    it('a codec whose locate() throws holds the item (fail closed in development: an overlay that shadows source is not undone by a retry)', async () => {
        const h = await stage();
        const reg = registryFor(PKG, ['app'], ['held_app']);
        (reg.resolve(PKG, 'app') as any).locate = async () => { throw new Error('index unreadable'); };
        (h.protocol as any).getServicesRegistry = () => new Map<string, unknown>([['design-codec', reg]]);
        await expect(h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PKG } as any)).rejects.toMatchObject({ code: 'CODEC_HELD' });
    });
});

describe('the pair path through promoteDraftForPublish (re-review R3)', () => {
    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'development');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

    /** A draft keyed under `PKG` (standing in for an App's `.custom` pair) whose body declares `overrides.package` of the holder. */
    async function pairStage(heldNames: string[]) {
        const h = makeEngine('rollingBack');
        const protocol = new ObjectStackProtocolImplementation(h.engine);
        const reg = registryFor('app.holder', ['app'], heldNames);
        (protocol as any).getServicesRegistry = () => new Map<string, unknown>([['design-codec', reg]]);
        // The holder package ships the app it is overridden for (the save door checks `overrides` against it).
        h.engine.manifests = new Set(['app.holder']); // a booted code package: a read-only base
        const shipped = { name: 'held_app', label: 'Held', _packageId: 'app.holder' };
        h.engine.registry.listItems = (type: string) => (type === 'app' ? [shipped] : []);
        h.engine.registry.getItem = (type: string, name: string) => (type === 'app' && name === 'held_app' ? shipped : undefined);
        await (protocol as any).saveMetaItem({
            type: 'app', name: 'held_app', packageId: PAIR, mode: 'draft',
            item: { name: 'held_app', label: 'Held', overrides: { package: 'app.holder', basedOn: '1.0.0' } },
        });
        return { ...h, protocol };
    }

    it('a pair draft declaring overrides.package of a codec holder is refused when that codec locates the item', async () => {
        const h = await pairStage(['held_app']);
        await expect(h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PAIR } as any)).rejects.toMatchObject({ code: 'CODEC_HELD', status: 409 });
        expect(h.active()).toEqual([]);
        const res = await h.protocol.publishPackageDrafts({ packageId: PAIR });
        expect(res.failed.find((f: any) => f.name === 'held_app')).toMatchObject({ code: 'CODEC_HELD' });
        expect(h.active()).toEqual([]);
    });

    it('…and it is not refused for a name the holder\'s codec does not locate', async () => {
        const h = await pairStage([]);
        expect((await h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PAIR } as any)).success).toBe(true);
    });

    it('a draft that declares no override and is keyed under no holder is not recognised (undeclared same-name pair drafts are refused at save)', async () => {
        const h = makeEngine('rollingBack');
        const protocol = new ObjectStackProtocolImplementation(h.engine);
        const reg = registryFor('app.holder', ['app'], ['held_app']);
        (protocol as any).getServicesRegistry = () => new Map<string, unknown>([['design-codec', reg]]);
        await (protocol as any).saveMetaItem({ type: 'app', name: 'held_app', item: { name: 'held_app', label: 'X' }, packageId: PKG, mode: 'draft' });
        expect((await protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PKG } as any)).success).toBe(true);
    });
});

describe('CODEC_HELD is a development rule: production is unchanged', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

    it.each(['production', 'test', ''])('NODE_ENV=%j: a held item publishes (per item and per package)', async (env) => {
        vi.stubEnv('NODE_ENV', env);
        const h = await stage();
        expect((await h.protocol.publishMetaItem({ type: 'app', name: 'held_app', packageId: PKG } as any)).success).toBe(true);
        const res = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(res).toMatchObject({ success: true, publishedCount: 1 });
        expect(names(h.active())).toEqual(['app/held_app', 'dashboard/plain_dash']);
    });
});

describe('who holds a draft (the packages a codec is looked up under)', () => {
    it('the draft key, the body stamp and a pair draft\'s `overrides.package` are all candidates, once each', () => {
        expect(codecHolderCandidates({ draftKey: 'app.x.custom', body: { _packageId: 'app.x.custom', overrides: { package: 'app.x', basedOn: '1.0.0' } } }).sort())
            .toEqual(['app.x', 'app.x.custom']);
        expect(codecHolderCandidates({ draftKey: null, body: { name: 'n' } })).toEqual([]);
        expect(codecHolderCandidates({ draftKey: 'p', body: undefined })).toEqual(['p']);
    });
});
