// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — default-form precedence across packages.
 *
 * Two packages each ship a default form under the same key
 * (`crm_contract.form`, `isDefault`). The package later in the composition
 * (install order) wins, on the effective `GET /meta/view` list, whatever order
 * the registry happens to hold the two items in. A package-scoped read keeps
 * each package's own form (Studio Data → Form on its own route).
 */
import { describe, expect, it } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

const HOTCRM = 'app.objectstack.hotcrm';
const TCRM = 'app.tcrm';

const defaultForm = (pkg: string, marker: string) => ({
    __type: 'view',
    name: 'crm_contract.form',
    object: 'crm_contract',
    viewKind: 'form',
    isDefault: true,
    order: 1,
    _packageId: pkg,
    config: { type: 'simple', sections: [{ name: marker, fields: ['name'] }] },
});
const namedForm = (pkg: string) => ({
    __type: 'view',
    name: `crm_contract.${pkg}_wizard`,
    object: 'crm_contract',
    viewKind: 'form',
    isDefault: false,
    order: 2,
    _packageId: pkg,
    config: { type: 'wizard', sections: [] },
});

/** `installOrder` is the composition order: first installed first. */
function makeEngine(items: any[], installOrder: string[]) {
    const packages = installOrder.map((id) => ({ manifest: { id }, id }));
    return {
        registry: {
            listItems: (type: string, packageId?: string) => {
                const forType = items.filter((i) => i.__type === type);
                return (packageId ? forType.filter((i) => i._packageId === packageId) : forType)
                    .map(({ __type, ...rest }) => rest);
            },
            getAllPackages: () => packages,
            getPackage: (id: string) => packages.find((p) => p.id === id),
            isPackageDisabled: () => false,
            registerItem: () => {},
            getItem: () => undefined,
            applyNavContributions: (app: unknown) => app,
        },
        async find() { return []; },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query); return null;
        },
    } as any;
}

const markerOf = (item: any) => item.config.sections[0].name;

describe('CD6: same-key default forms resolve by package composition order', () => {
    const hot = defaultForm(HOTCRM, 'hotcrm_marker');
    const tcrm = defaultForm(TCRM, 'tcrm_marker');

    it.each([
        ['TCRM item registered first', [tcrm, hot]],
        ['TCRM item registered last', [hot, tcrm]],
    ])('serves one crm_contract.form, the later package\'s (%s)', async (_label, items) => {
        const p = new ObjectStackProtocolImplementation(makeEngine(items, [HOTCRM, TCRM]));
        const res: any = await p.getMetaItems({ type: 'view' });
        const forms = res.items.filter((i: any) => i.name === 'crm_contract.form');
        expect(forms).toHaveLength(1);
        expect(forms[0]._packageId).toBe(TCRM);
        expect(markerOf(forms[0])).toBe('tcrm_marker');
    });

    it('follows the composition order, not the package name', async () => {
        const p = new ObjectStackProtocolImplementation(makeEngine([tcrm, hot], [TCRM, HOTCRM]));
        const res: any = await p.getMetaItems({ type: 'view' });
        const forms = res.items.filter((i: any) => i.name === 'crm_contract.form');
        expect(forms.map((f: any) => f._packageId)).toEqual([HOTCRM]);
    });

    it('stamps the served default form with its package composition rank', async () => {
        const p = new ObjectStackProtocolImplementation(makeEngine([hot, tcrm], [HOTCRM, TCRM]));
        const res: any = await p.getMetaItems({ type: 'view' });
        const form = res.items.find((i: any) => i.name === 'crm_contract.form');
        expect(form._packageRank).toBe(1);
    });

    it('keeps every named (non-default) form of both packages', async () => {
        const p = new ObjectStackProtocolImplementation(
            makeEngine([tcrm, namedForm(TCRM), hot, namedForm(HOTCRM)], [HOTCRM, TCRM]),
        );
        const res: any = await p.getMetaItems({ type: 'view' });
        expect(res.items.map((i: any) => i.name).sort()).toEqual([
            'crm_contract.app.objectstack.hotcrm_wizard',
            'crm_contract.app.tcrm_wizard',
            'crm_contract.form',
        ].sort());
    });

    it('a package-scoped read still serves that package\'s own form', async () => {
        const p = new ObjectStackProtocolImplementation(makeEngine([tcrm, hot], [HOTCRM, TCRM]));
        const own: any = await p.getMetaItems({ type: 'view', packageId: HOTCRM });
        expect(own.items.map(markerOf)).toEqual(['hotcrm_marker']);
        const other: any = await p.getMetaItems({ type: 'view', packageId: TCRM });
        expect(other.items.map(markerOf)).toEqual(['tcrm_marker']);
    });

    it('the per-package layer keeps both packages\' forms', async () => {
        const p = new ObjectStackProtocolImplementation(makeEngine([tcrm, hot], [HOTCRM, TCRM]));
        const res: any = await p.getMetaItemsPerPackage({ type: 'view' });
        expect(res.items.filter((i: any) => i.name === 'crm_contract.form')).toHaveLength(2);
    });
});
