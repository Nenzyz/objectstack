// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — `GET /meta/view?object=<object>`: list order and dedupe of same-key
 * default forms. The package later in the composition wins (`_packageRank`,
 * stamped by the protocol), whatever order the registry listed them in.
 */
import { describe, expect, it } from 'vitest';
import { viewsOfObject } from './meta-view-object-list.js';

const form = (pkg: string | undefined, rank: number | undefined, extra: Record<string, unknown> = {}) => ({
    name: 'crm_contract.form', object: 'crm_contract', viewKind: 'form', isDefault: true, order: 1,
    ...(pkg ? { _packageId: pkg } : {}), ...(rank === undefined ? {} : { _packageRank: rank }), ...extra,
});
const list = (name: string, order: number) => ({ name, object: 'crm_contract', viewKind: 'list', order });

describe('CD6: viewsOfObject', () => {
    const hot = form('app.objectstack.hotcrm', 3);
    const tcrm = form('app.tcrm', 9);

    it.each([[[tcrm, hot]], [[hot, tcrm]]])('keeps the higher-ranked default form in any arrival order', (items) => {
        const out = viewsOfObject(items as any[], 'crm_contract');
        expect(out).toHaveLength(1);
        expect(out[0]._packageId).toBe('app.tcrm');
    });

    it('filters to the object and sorts by order then name, as before', () => {
        const out = viewsOfObject([
            list('crm_contract.b', 2), { ...list('crm_task.x', 0), object: 'crm_task' }, list('crm_contract.a', 2), list('crm_contract.c', 1),
        ] as any[], 'crm_contract');
        expect(out.map((v: any) => v.name)).toEqual(['crm_contract.c', 'crm_contract.a', 'crm_contract.b']);
    });

    it('keeps named forms and list views of both packages', () => {
        const named = (pkg: string) => ({ ...form(pkg, 1), name: `crm_contract.${pkg}_x`, isDefault: false });
        const out = viewsOfObject([hot, named('a'), tcrm, named('b')] as any[], 'crm_contract');
        expect(out.map((v: any) => v.name).sort()).toEqual(['crm_contract.a_x', 'crm_contract.b_x', 'crm_contract.form']);
    });

    it('an unranked default form never displaces a ranked one, and unranked pairs keep the last arrival', () => {
        const a = form('p1', undefined, { marker: 'a' });
        const b = form('p2', undefined, { marker: 'b' });
        expect((viewsOfObject([a, b] as any[], 'crm_contract')[0] as any).marker).toBe('b');
        expect(viewsOfObject([tcrm, a] as any[], 'crm_contract')[0]._packageId).toBe('app.tcrm');
    });

    it('a package-less default form (an environment customization) outranks every package', () => {
        const env = form(undefined, undefined);
        expect(viewsOfObject([env, tcrm] as any[], 'crm_contract')[0]._packageId).toBeUndefined();
        expect(viewsOfObject([tcrm, env] as any[], 'crm_contract')[0]._packageId).toBeUndefined();
    });
});
