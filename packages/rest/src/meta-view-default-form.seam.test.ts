// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — one answer through every seam. A real `SchemaRegistry` and a real
 * protocol hold two packages' default `crm_contract.form`; the effective list,
 * `GET /meta/view?object=` (`viewsOfObject`), the by-item read, the app
 * bundle's per-view read (the same `getMetaItem`) and the rule the console and
 * the data adapter apply (`pickDefaultForm` over the served list) all name the
 * same package. Items are registered in both orders.
 */
import { describe, expect, it } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { expandViewContainer, pickDefaultForm } from '@objectstack/spec/ui';
import { viewsOfObject } from './meta-view-object-list.js';

const container = (marker: string) => ({
    name: 'crm_contract', object: 'crm_contract',
    form: { type: 'simple', sections: [{ name: marker, fields: ['name'] }] },
});

function build(installOrder: string[], registerOrder: string[]) {
    const registry = new SchemaRegistry() as any;
    for (const id of installOrder) {
        registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.replace(/\W/g, '_') }, 'code');
    }
    for (const id of registerOrder) {
        registry.registerItem('view', container(`m_${id}`), 'name', id);
        for (const item of expandViewContainer('crm_contract', container(`m_${id}`) as any)) registry.registerItem('view', item, 'name', id);
    }
    return new ObjectStackProtocolImplementation({ registry, async find() { return []; }, async findOne() { return null; } } as any) as any;
}

describe.each([
    ['install a,b; registered a,b', ['pkg.a', 'pkg.b'], ['pkg.a', 'pkg.b']],
    ['install a,b; registered b,a', ['pkg.a', 'pkg.b'], ['pkg.b', 'pkg.a']],
    ['install b,a; registered b,a', ['pkg.b', 'pkg.a'], ['pkg.b', 'pkg.a']],
    ['install b,a; registered a,b', ['pkg.b', 'pkg.a'], ['pkg.a', 'pkg.b']],
])('CD6 seam: %s', (_label, installOrder, registerOrder) => {
    const expected = installOrder[installOrder.length - 1];

    it('the list, ?object=, by-item, bundle and the shared rule all pick the later-installed package', async () => {
        const protocol = build(installOrder, registerOrder);
        const list: any = await protocol.getMetaItems({ type: 'view' });
        const forms = list.items.filter((i: any) => i.name === 'crm_contract.form');
        expect(forms.map((f: any) => f._packageId).sort()).toEqual([...installOrder].sort()); // ADR-0048: both kept
        expect(forms.every((f: any) => typeof f._packageRank === 'number')).toBe(true);        // and stamped

        const door = viewsOfObject(list.items, 'crm_contract').filter((v: any) => v.name === 'crm_contract.form');
        expect(door.map((v: any) => v._packageId)).toEqual([expected]);

        const byItem: any = await protocol.getMetaItem({ type: 'view', name: 'crm_contract.form' });
        expect(byItem.item._packageId).toBe(expected);

        // the bundle answers each view member through the same getMetaItem
        const bundleMember: any = await protocol.getMetaItem({ type: 'view', name: 'crm_contract.form' });
        expect(bundleMember.item._packageId).toBe(expected);

        // what the console's merge and the data adapter apply to the served list
        expect((pickDefaultForm(list.items) as any)._packageId).toBe(expected);
    });
});
