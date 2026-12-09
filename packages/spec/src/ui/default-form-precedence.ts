// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which default form a key resolves to when several packages each serve one.
 *
 * Every package that declares a container `form` expands it to the same key
 * (`<object>.form`) carrying `isDefault`. The effective view list keeps each
 * package's item (one item per package of a name), so every door that must
 * serve ONE form asks this rule: `GET /meta/view?object=`, the by-item read
 * of a bare name, the app bundle (through the by-item read), the console's
 * merge and the data adapter's per-object read.
 *
 * The total order, highest first:
 *
 *   1. an item bound to no package (an environment customization);
 *   2. an item of a ranked package, by `_packageRank`: the index of its
 *      package in the install order the server stamps. That order is the
 *      dependency-topological order of the artifact's packages (composition
 *      order among packages with no dependency edge between them). A package
 *      installed after boot, such as a `<base>.custom` pair or a runtime
 *      install, ranks after every package of the artifact, so it wins;
 *   3. an item of a package with no rank (the package is not in the registry's
 *      list, or the server did not stamp the list).
 *
 * Equal standing: the later arrival. Arrival order therefore decides only
 * between items the rule cannot tell apart.
 */

/**
 * The serving decorations this rule reads. They are not schema fields: the
 * server stamps `_packageId` on every served item and, on a default form,
 * `_packageRank` (`stampDefaultFormRanks` in `@objectstack/metadata-protocol`
 * produces exactly this shape). Naming them once here is the contract between
 * the stamp and every door that reads it.
 */
export interface DefaultFormRankStamp {
  /** The package the item belongs to; absent, empty or the `'sys_metadata'` sentinel for a package-less row. */
  readonly _packageId?: string;
  /** The package's index in the install order; absent when the package has no rank. */
  readonly _packageRank?: number;
}

interface DefaultFormLike {
  readonly viewKind?: unknown;
  readonly isDefault?: unknown;
  readonly name?: unknown;
  readonly object?: unknown;
  readonly _packageId?: unknown;
  readonly _packageRank?: unknown;
}

/** The id a package-less stored row carries (`boundPackageOf` in `@objectstack/metadata-protocol` reads it the same way). */
const PACKAGELESS_SENTINEL = 'sys_metadata';

/** A form view item that is its object's default form. */
export function isDefaultFormView(view: unknown): boolean {
  const v = view as DefaultFormLike | null | undefined;
  return !!v && typeof v === 'object' && v.viewKind === 'form' && v.isDefault === true && typeof v.name === 'string';
}

/** `[tier, rank]`: package-less 2, ranked 1, unranked package 0. */
function standing(view: DefaultFormLike): readonly [number, number] {
  if (typeof view._packageRank === 'number') return [1, view._packageRank];
  const pkg = view._packageId;
  return typeof pkg === 'string' && pkg !== '' && pkg !== PACKAGELESS_SENTINEL ? [0, 0] : [2, 0];
}

/** Does `candidate` take the key from `held`? True on equal standing (the later arrival wins). */
export function outranksDefaultForm(candidate: unknown, held: unknown): boolean {
  const [ct, cr] = standing(candidate as DefaultFormLike);
  const [ht, hr] = standing(held as DefaultFormLike);
  return ct !== ht ? ct > ht : cr >= hr;
}

/** The winning default form among `items` (any order), or undefined when none is one. */
export function pickDefaultForm<T>(items: readonly T[]): T | undefined {
  let winner: T | undefined;
  for (const it of items) {
    if (!isDefaultFormView(it)) continue;
    if (winner === undefined || outranksDefaultForm(it, winner)) winner = it;
  }
  return winner;
}

/**
 * `items` with ONE default form per `(object, name)`: the winner. Every other
 * item (lists, named forms, the winners) stays, in its place.
 */
export function dropOutrankedDefaultForms<T>(items: readonly T[]): T[] {
  const winners = new Map<string, T>();
  const keyOf = (it: T) => `${String((it as DefaultFormLike).object ?? '')}\u0000${String((it as DefaultFormLike).name)}`;
  for (const it of items) {
    if (!isDefaultFormView(it)) continue;
    const held = winners.get(keyOf(it));
    if (held === undefined || outranksDefaultForm(it, held)) winners.set(keyOf(it), it);
  }
  return items.filter((it) => !isDefaultFormView(it) || winners.get(keyOf(it)) === it);
}
