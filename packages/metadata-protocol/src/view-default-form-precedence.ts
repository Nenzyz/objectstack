// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — the rank half of the default-form rule.
 *
 * Every package that declares a container `form` expands it to the same key,
 * `<object>.form`, carrying `isDefault`. The list keeps every package's item
 * (ADR-0048) and stamps each default form with `_packageRank`; the rule that
 * reads it, shared by every door that serves ONE form, is
 * `@objectstack/spec/ui` `default-form-precedence`.
 *
 * ## What the rank is
 *
 * The index of the item's package in the registry's package list
 * (`getAllPackages()`), which is the order `installPackage` ran. For an
 * artifact that is the dependency-topological order of its packages
 * (`resolvePluginOrder`: a package after the packages it depends on),
 * and, among packages with no dependency edge between them, the artifact's
 * `packages` order, which is the composition order. So:
 *
 *  - a package that depends on another always outranks it, and independent
 *    packages rank by composition position;
 *  - a package installed after boot (an environment's `<base>.custom` pair,
 *    a runtime install) ranks after every package of the artifact, so its
 *    default form wins;
 *  - removing and installing a package again moves it to the end.
 *
 * It never reads the registry's item insertion order (an artifact loader
 * registers a package's views whenever it reaches them) and never a name.
 */

import { isDefaultFormView, type DefaultFormRankStamp } from '@objectstack/spec/ui';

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
        if (!isDefaultFormView(it)) return it;
        const pkg = it._packageId;
        const rank = typeof pkg === 'string' && pkg !== '' ? ranks.get(pkg) : undefined;
        return rank === undefined ? it : { ...it, _packageRank: rank } satisfies DefaultFormRankStamp;
    }) as T[];
}
