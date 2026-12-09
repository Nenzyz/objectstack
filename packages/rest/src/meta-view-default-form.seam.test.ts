// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — one answer through every seam. A real `SchemaRegistry` and a real
 * protocol hold two packages' default `crm_contract.form`; the effective list,
 * `GET /meta/view?object=` (`viewsOfObject`), the by-item read, the app
 * bundle (the mounted `GET /meta/app/:appId/bundle` route of a real
 * `RestServer`, its views read through the real protocol) and the rule the
 * console and the data adapter apply (`pickDefaultForm` over the served list)
 * all name the same package. Items are registered in both orders.
 *
 * The console's own merge lives in the ui package and cannot be imported here;
 * `MetadataProvider.merge.test.ts` pins it with the same rule.
 */
import { describe, expect, it } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { expandViewContainer, pickDefaultForm } from '@objectstack/spec/ui';
import { RestServer } from './rest-server.js';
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

        // the real bundle route, its view members read through the real protocol
        const bundled = await bundleViews(protocol);
        const bundledForms = bundled.filter((v: any) => v.name === 'crm_contract.form');
        expect(bundledForms.map((v: any) => (v.item ?? v)._packageId)).toEqual([expected]);

        // what the console's merge and the data adapter apply to the served list
        expect((pickDefaultForm(list.items) as any)._packageId).toBe(expected);
    });
});

/** Mount a real RestServer over `protocol` (apps and objects stubbed) and read the app bundle's views. */
async function bundleViews(protocol: any): Promise<any[]> {
    const app = { name: 'crm', label: 'CRM', navigation: [{ id: 'nav', type: 'object', objectName: 'crm_contract' }] };
    const objects = [{ name: 'crm_contract', label: 'Contract', fields: { name: { type: 'text', label: 'Name' } } }];
    const wrapped: any = {
        getDiscovery: async () => ({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: async () => ({ types: ['app', 'object', 'view'] }),
        getMetaItems: async (req: any) => req.type === 'object' ? { type: 'object', items: objects }
            : req.type === 'view' ? protocol.getMetaItems(req) : { type: req.type, items: [] },
        getMetaItem: async (req: any) => req.type === 'app' ? { type: 'app', name: 'crm', item: app, lock: 'none', editable: true, deletable: true, resettable: false }
            : req.type === 'object' ? { type: 'object', name: 'crm_contract', item: objects[0], lock: 'none', editable: true, deletable: true, resettable: false }
            : protocol.getMetaItem(req),
    };
    const server: any = { get: () => {}, post: () => {}, put: () => {}, delete: () => {}, patch: () => {}, use: () => {}, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server, wrapped, {} as any);
    rest.resolveExecCtx = async () => ({ userId: 'u', systemPermissions: [] });
    rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => [] });
    rest.serviceExistsProvider = () => true;
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/app/:appId/bundle');
    const res: any = { statusCode: 200, body: undefined, headers: {} };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = (b: any) => { res.body = b; return res; };
    res.send = () => res; res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
    res.setHeader = () => {}; res.write = () => {}; res.end = () => {};
    await route.handler({ method: 'GET', path: '/api/v1/meta/app/crm/bundle', params: { appId: 'crm' }, query: {}, body: {}, headers: {} }, res);
    expect(res.statusCode).toBe(200);
    return res.body.views;
}
