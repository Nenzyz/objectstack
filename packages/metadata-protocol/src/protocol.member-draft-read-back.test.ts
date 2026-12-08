// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [S-FD1 / F4, ADR-0146 D3 amendment 2026-11-06, spec D8] A customization draft
 * of a read-only MEMBER package of an App is filed in the App's pair, as a
 * declared override of the member. The strict draft read naming the member
 * must find it (it answered 404 `no_draft` because the draft read never asked
 * the pair), and a read naming an unrelated package must not.
 */
import './lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

const APP = 'app.vendor.crm';
const APP_PAIR = 'app.vendor.crm.custom';
const MEMBER = 'app.team.orders';
const OTHER = 'app.team.other';
const MANIFESTS: Record<string, Record<string, unknown>> = {
    [APP]: { type: 'app', dependencies: {}, version: '6.7.0', namespace: 'crm' },
    [APP_PAIR]: { type: 'app', dependencies: { [APP]: '^6' }, version: '0.1.0', namespace: 'crm_custom' },
    [MEMBER]: { dependencies: { [APP]: '*' }, version: '1.0.0', namespace: 'orders' },
    [OTHER]: { dependencies: {}, version: '1.0.0', namespace: 'other' },
};
const PAGE = 'team_contract_record';

type Row = Record<string, any>;
const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => v === undefined || (row[k] ?? null) === v);

function makeProtocol(rows: Row[]) {
    const engine: any = {
        manifests: new Map([[APP, {}], [MEMBER, {}], [OTHER, {}]]),
        async find(t: string, q?: { where?: Record<string, unknown> }) {
            return t === 'sys_metadata' ? rows.filter((r) => matches(r, q?.where)) : [];
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            return t === 'sys_metadata' ? (rows.find((r) => matches(r, q.where)) ?? null) : null;
        },
        async syncObjectSchema() { return true; },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: (id: string) => (MANIFESTS[id] ? { manifest: { id, ...MANIFESTS[id] } } : undefined),
            getAllPackages: () => Object.keys(MANIFESTS).map((id) => ({ manifest: { id, ...MANIFESTS[id] } })),
            isPackageDisabled: () => false,
            getArtifactItem: () => undefined,
            applyNavContributions: (a: unknown) => a,
        },
    };
    return new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_1') as any;
}

const pairDraft = (): Row => ({
    id: 'r1', type: 'page', name: PAGE, organization_id: null, package_id: APP_PAIR, state: 'draft', version: 1,
    metadata: JSON.stringify({
        name: PAGE, label: 'Edited', type: 'record', object: 'tcrm_contract',
        overrides: { package: MEMBER, basedOn: '1.0.0' },
    }),
    checksum: 'sha-1',
});

describe('[S-FD1] the draft read back by item from the member package route', () => {
    it('?state=draft&package=<member> serves the draft filed in the App pair, as the member\'s item', async () => {
        const protocol = makeProtocol([pairDraft()]);
        const res = await protocol.getMetaItem({ type: 'page', name: PAGE, packageId: MEMBER, state: 'draft' });
        expect(res.item.label).toBe('Edited');
        expect(res.item._packageId).toBe(MEMBER);
    });

    it('a package the draft does not override still answers no draft (404 no_draft)', async () => {
        const protocol = makeProtocol([pairDraft()]);
        await expect(protocol.getMetaItem({ type: 'page', name: PAGE, packageId: OTHER, state: 'draft' }))
            .rejects.toMatchObject({ message: expect.stringMatching(/draft/i) });
    });

    it('the member\'s own draft row still wins over the pair\'s', async () => {
        const own: Row = { ...pairDraft(), id: 'r2', package_id: MEMBER, metadata: JSON.stringify({ name: PAGE, label: 'Own', type: 'record', object: 'tcrm_contract' }) };
        const protocol = makeProtocol([pairDraft(), own]);
        const res = await protocol.getMetaItem({ type: 'page', name: PAGE, packageId: MEMBER, state: 'draft' });
        expect(res.item.label).toBe('Own');
    });

    it('the 404 is NO_DRAFT with status 404', async () => {
        const protocol = makeProtocol([pairDraft()]);
        const err: any = await protocol.getMetaItem({ type: 'page', name: PAGE, packageId: OTHER, state: 'draft' }).catch((e: unknown) => e);
        expect(err.code ?? err.error?.code).toMatch(/NO_DRAFT/);
        expect(err.status ?? err.statusCode).toBe(404);
    });

    // CD1 review, finding 3: a draft that declares a FORMER owner of the item is
    // held by that owner's route (the `_drafts` list filter), so the by-name draft
    // read from the new owner's route must not serve it either: the list and the
    // read agree.
    it('a draft declaring the former owner of an item that moved here is not served from the new owner\'s route', async () => {
        const moved: Row = { ...pairDraft(), metadata: JSON.stringify({ name: PAGE, label: 'Moved', type: 'record', object: 'x', overrides: { package: 'app.team.legacy' } }) };
        const protocol = makeProtocol([moved]);
        vi.spyOn(protocol, 'shippedArtifactsOf').mockImplementation(((_t: string, _n: string, _p?: string, _m?: string) => [{ _packageId: MEMBER }]) as never);
        const res = await protocol.getMetaItem({ type: 'page', name: PAGE, packageId: MEMBER, state: 'draft' }).catch((e: any) => e);
        expect(res).toBeInstanceOf(Error);
        expect(res.code ?? res.error?.code).toMatch(/NO_DRAFT/);
    });
});
