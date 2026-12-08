// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — which package's default form a key resolves to.
 *
 * Every package that declares a container `form` expands it to the same key,
 * `<object>.form`, carrying `isDefault`. When two packages declare one for the
 * same object (HotCRM's `crm_contract.form` and a later package's), the
 * package later in the composition (install order) wins. That is the one rule
 * every door answers: the effective `GET /meta/view[?object=]` list, the
 * by-name read (which already resolves that way) and the console's merge
 * (`mergeViewsIntoObjects`, which reads `_packageRank`).
 *
 * It rests on the package's install order, never on the registry's item
 * insertion order (an artifact loader registers a package's views whenever
 * it reaches them, so `Map` order is arrival order, not composition order) and
 * never on the package name.
 *
 * Only the effective list is narrowed. Each package's own form stays on its
 * own address (`?package=`, the per-package layer, Studio's Data → Form).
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
 * Keep ONE default form per `<object>` key, the later package's, and stamp each
 * default form with `_packageRank`. An item bound to no package (an
 * environment customization) outranks every package. Everything else, and the
 * order of what is kept, is left as it was.
 */
export function resolveDefaultFormPrecedence<T>(items: readonly T[], ranks: ReadonlyMap<string, number>): T[] {
    const rankOf = (it: any): number => {
        const pkg = it?._packageId;
        if (typeof pkg !== 'string' || pkg === '') return Number.MAX_SAFE_INTEGER;
        return ranks.get(pkg) ?? -1;
    };
    const winner = new Map<string, any>();
    for (const it of items as any[]) {
        if (!isDefaultForm(it)) continue;
        const key = `${it.object ?? ''}\u0000${it.name}`;
        const held = winner.get(key);
        // Equal rank (one package, or two unranked): the later arrival, as before.
        if (held === undefined || rankOf(it) >= rankOf(held)) winner.set(key, it);
    }
    const out: T[] = [];
    for (const it of items as any[]) {
        if (!isDefaultForm(it)) { out.push(it); continue; }
        if (winner.get(`${it.object ?? ''}\u0000${it.name}`) !== it) continue;
        const rank = rankOf(it);
        out.push(rank >= 0 && rank !== Number.MAX_SAFE_INTEGER ? { ...it, _packageRank: rank } : it);
    }
    return out;
}
