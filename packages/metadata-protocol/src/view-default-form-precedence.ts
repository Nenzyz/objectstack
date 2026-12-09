// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — which package's default form a key resolves to.
 *
 * Every package that declares a container `form` expands it to the same key,
 * `<object>.form`, carrying `isDefault`. When two packages declare one for the
 * same object (HotCRM's `crm_contract.form` and a later package's), the
 * package later in the composition (install order) wins. That is the one rule
 * every door answers: `GET /meta/view?object=` (`viewsOfObject`), the by-name
 * read (which already resolves that way) and the console's merge
 * (`mergeViewsIntoObjects`); the last two read the `_packageRank` stamped here.
 *
 * It rests on the package's install order, never on the registry's item
 * insertion order (an artifact loader registers a package's views whenever
 * it reaches them, so `Map` order is arrival order, not composition order) and
 * never on the package name.
 *
 * The list is not narrowed here: each package's own form stays on its own
 * address (`?package=`, the per-package layer, Studio's Data → Form).
 */

/** A package id → its index in the composition (install order). */
export function packageCompositionRanks(registry: unknown): ReadonlyMap<string, number> {
    const ranks = new Map<string, number>();
    const all = (registry as { getAllPackages?: () => unknown } | null | undefined)?.getAllPackages?.();
    if (!Array.isArray(all)) return ranks;
    for (const pkg of all) {
        const id = (pkg as { manifest?: { id?: unknown }; id?: unknown } | null)?.manifest?.id
            ?? (pkg as { id?: unknown } | null)?.id;
        if (typeof id === 'string' && !ranks.has(id)) ranks.set(id, ranks.size);
    }
    return ranks;
}

const isDefaultForm = (it: any): boolean =>
    !!it && typeof it === 'object' && it.viewKind === 'form' && it.isDefault === true && typeof it.name === 'string';

/**
 * Stamp each default form with `_packageRank` (its package's index in the
 * composition). The list still holds every package's item of the name
 * (ADR-0048: the anonymous form doors and the export read it that way); the
 * doors that pick ONE form per key (`GET /meta/view?object=` in
 * `@objectstack/rest`, the console's `mergeViewsIntoObjects`) read the rank, so
 * they agree whatever order the items arrive in. A package-less item (an
 * environment customization) and an item of an unranked package carry none.
 */
export function stampDefaultFormRanks<T>(items: readonly T[], ranks: ReadonlyMap<string, number>): T[] {
    return (items as any[]).map((it) => {
        if (!isDefaultForm(it)) return it;
        const pkg = it._packageId;
        const rank = typeof pkg === 'string' && pkg !== '' ? ranks.get(pkg) : undefined;
        return rank === undefined ? it : { ...it, _packageRank: rank };
    }) as T[];
}
