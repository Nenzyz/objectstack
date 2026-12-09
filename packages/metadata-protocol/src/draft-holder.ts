// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [CD1 review, findings 1 and 3] Whether a package route holds a draft of the
 * App's shared customization pair. A draft declares the package it overrides
 * (`overridesPackage`, the body's `overrides.package`); a package route holds
 * the drafts that declare it, and those that declare none. With no route named
 * (the App-level view) every draft is held.
 *
 * The one rule the `_drafts` list filter, the Changes dialog, the batch publish
 * and the strict draft read agree on. A draft that moved packages declares its
 * FORMER owner, so it is held by that route only and is not served from the new
 * owner's by-name draft read either.
 */
export function draftHeldBy(
    draft: { overridesPackage?: string | undefined },
    holdsPackage: string | null | undefined,
): boolean {
    if (!holdsPackage) return true;
    return draft.overridesPackage === undefined || draft.overridesPackage === holdsPackage;
}
