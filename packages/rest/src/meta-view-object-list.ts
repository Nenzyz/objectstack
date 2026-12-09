// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — the view switcher's list: `GET /meta/view?object=<object>`.
 *
 * The views of one object, ordered by `order` then name. Two packages can each
 * serve a default form under the same key (`<object>.form`); one is kept, the
 * package later in the composition, by the `_packageRank` the protocol stamps
 * (`stampDefaultFormRanks`), so the answer does not depend on the order the
 * registry listed them in. A package-less default form (an environment
 * customization) outranks every package. Without a rank on either item the
 * later arrival stays, as before. Named forms and list views are untouched.
 */

const isDefaultForm = (v: any): boolean =>
    v.viewKind === 'form' && v.isDefault === true && typeof v.name === 'string';

const rankOf = (v: any): number => {
    if (typeof v._packageRank === 'number') return v._packageRank;
    return typeof v._packageId === 'string' && v._packageId !== '' ? -1 : Number.MAX_SAFE_INTEGER;
};

export function viewsOfObject(list: readonly any[], object: string): any[] {
    const mine = list.filter((v: any) => v && typeof v === 'object' && v.viewKind && v.object === object);
    const winner = new Map<string, any>();
    for (const v of mine) {
        if (!isDefaultForm(v)) continue;
        const held = winner.get(v.name);
        if (held === undefined || rankOf(v) >= rankOf(held)) winner.set(v.name, v);
    }
    return mine
        .filter((v: any) => !isDefaultForm(v) || winner.get(v.name) === v)
        .sort((a: any, b: any) =>
            ((a.order ?? 0) as number) - ((b.order ?? 0) as number) ||
            String(a.name).localeCompare(String(b.name)));
}
