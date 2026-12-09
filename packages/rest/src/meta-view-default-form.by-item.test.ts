// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — the by-item door (`GET /meta/view/<name>`, and the app bundle, which
 * answers each view member through the same `getMetaItem`) follows the same
 * default-form rule as the list: of several packages' default forms under one
 * key, the package installed later wins, whatever order their items were
 * registered in. Real `SchemaRegistry`, real protocol.
 */
import { describe, expect, it } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { expandViewContainer } from '@objectstack/spec/ui';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';

const manifest = (id: string, namespace: string) => ({ id, name: id, version: '1.0.0', type: 'app', namespace });
const container = (marker: string) => ({
    name: 'crm_contract', object: 'crm_contract',
    form: { type: 'simple', sections: [{ name: marker, fields: ['name'] }] },
});

/** Install `installOrder`, then register each package's view container in `registerOrder`. */
function build(installOrder: string[], registerOrder: string[]) {
    const registry = new SchemaRegistry() as any;
    for (const id of installOrder) registry.installPackage(manifest(id, id.replace(/\W/g, '_')), 'code');
    for (const id of registerOrder) {
        // as the artifact loader registers a package's container: the container, then each expanded item
        registry.registerItem('view', container(`m_${id}`), 'name', id);
        for (const item of expandViewContainer('crm_contract', container(`m_${id}`) as any)) registry.registerItem('view', item, 'name', id);
    }
    const engine: any = { registry, async find() { return []; }, async findOne() { return null; } };
    return new ObjectStackProtocolImplementation(engine) as any;
}
const markerOf = (item: any) => (item?.config ?? item)?.sections?.[0]?.name;

describe('CD6: the by-item read of a bare default-form name picks the later package', () => {
    it.each([
        ['registered in install order', ['pkg.a', 'pkg.b'], ['pkg.a', 'pkg.b']],
        ['registered in reverse install order', ['pkg.a', 'pkg.b'], ['pkg.b', 'pkg.a']],
        ['install order is not alphabetical', ['pkg.b', 'pkg.a'], ['pkg.b', 'pkg.a']],
        ['install order is not alphabetical, reverse registration', ['pkg.b', 'pkg.a'], ['pkg.a', 'pkg.b']],
    ])('%s', async (_label, installOrder, registerOrder) => {
        const protocol = build(installOrder, registerOrder);
        const later = installOrder[installOrder.length - 1];
        const one: any = await protocol.getMetaItem({ type: 'view', name: 'crm_contract.form' });
        expect(one.item._packageId).toBe(later);
        expect(markerOf(one.item)).toBe(`m_${later}`);
    });

    it('the list stamps the same package the by-item read serves', async () => {
        const protocol = build(['pkg.a', 'pkg.b'], ['pkg.b', 'pkg.a']);
        const list: any = await protocol.getMetaItems({ type: 'view' });
        const forms = list.items.filter((i: any) => i.name === 'crm_contract.form');
        const top = forms.reduce((a: any, b: any) => (b._packageRank > a._packageRank ? b : a));
        const one: any = await protocol.getMetaItem({ type: 'view', name: 'crm_contract.form' });
        expect(one.item._packageId).toBe(top._packageId);
    });

    it('a package-addressed read still serves that package\'s own form', async () => {
        const protocol = build(['pkg.a', 'pkg.b'], ['pkg.a', 'pkg.b']);
        const a: any = await protocol.getMetaItem({ type: 'view', name: 'crm_contract.form', packageId: 'pkg.a' });
        expect(markerOf(a.item)).toBe('m_pkg.a');
    });
});
