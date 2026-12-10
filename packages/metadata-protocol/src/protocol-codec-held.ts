// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157 D1 at the publish doors: in development, a draft whose item is held by a registered design codec
 * is never promoted to `active`. The codec's package holds the item's SOURCE; a published overlay would
 * silently shadow it (ADR-0146's `.custom` replaces the item whole).
 *
 * The rule has one decision point, {@link codecHeldRefusal}, asked by `promoteDraftForPublish`. That method is
 * the single place both publish doors (`publishMetaItem`, `publishPackageDrafts`, which the Setup item page,
 * Studio and every API client reach) promote a draft through, so there is no second door to forget. A package
 * publish is already all-or-nothing: a held draft refuses the WHOLE request (nothing is published, every draft
 * stays pending, the response names the held item), rather than skipping it and publishing the rest.
 *
 * Production is unchanged: the condition is `isDevMetadataEndpointEnabled`, the gate of the dev-only doors.
 */

import { isDevMetadataEndpointEnabled } from '@objectstack/metadata';

/** Kernel service name of the registry (`DESIGN_CODEC_SERVICE` in `@objectstack/spec/contracts`). */
const DESIGN_CODEC_SERVICE = 'design-codec';

/** The slice of `IDesignCodecRegistry` the gate reads; a codec answers `locate(type, name)` non-null for an item it holds. */
interface CodecLookup {
    resolve(packageId: string, type: string): { locate?(type: string, name: string): unknown } | undefined;
}

/**
 * The packages a draft can be held by: the package its draft row is keyed under, the package its body is
 * stamped with, and, for a draft filed in an App's customization pair, the package it `overrides` (the holder
 * of the source item). Each once; none when the draft names no package.
 */
export function codecHolderCandidates(draft: { draftKey: string | null | undefined; body: unknown }): string[] {
    const out = new Set<string>();
    if (typeof draft.draftKey === 'string' && draft.draftKey) out.add(draft.draftKey);
    const body = draft.body && typeof draft.body === 'object' ? (draft.body as Record<string, unknown>) : undefined;
    if (typeof body?._packageId === 'string' && body._packageId) out.add(body._packageId);
    const overrides = body?.overrides;
    if (overrides && typeof overrides === 'object') {
        const pkg = (overrides as Record<string, unknown>).package;
        if (typeof pkg === 'string' && pkg) out.add(pkg);
    }
    return [...out];
}

/**
 * The refusal for publishing `type/name` while a design codec holds it, or `null` (not development, no
 * registry, or no candidate package's codec holds THIS item).
 *
 * Held is decided per ITEM, by the predicate the dev doors and the Studio probe use: the codec's
 * `locate(type, name)` answers non-null. A codec being registered for a package and type holds only the items
 * its source files declare: a page or view made in Studio inside that package is not held and publishes
 * normally. A `locate` that throws is read as held: in development the refusal is the safe side (an overlay
 * that shadows source is not undone by a retry), and the author sees the error name the package.
 */
export async function codecHeldRefusal(args: {
    services: (() => Map<string, unknown>) | undefined;
    type: string;
    name: string;
    candidates: readonly string[];
    env?: Record<string, string | undefined>;
}): Promise<Error | null> {
    if (!isDevMetadataEndpointEnabled(args.env)) return null;
    let registry: CodecLookup | undefined;
    try {
        registry = args.services?.().get(DESIGN_CODEC_SERVICE) as CodecLookup | undefined;
    } catch {
        registry = undefined;
    }
    if (!registry || typeof registry.resolve !== 'function') return null;
    let holder: string | undefined;
    for (const pkg of args.candidates) {
        const codec = registry.resolve(pkg, args.type);
        if (!codec || typeof codec.locate !== 'function') continue;
        let located: unknown;
        try {
            located = await codec.locate(args.type, args.name);
        } catch {
            located = true;
        }
        if (located !== null && located !== undefined) {
            holder = pkg;
            break;
        }
    }
    if (!holder) return null;
    const err: Error & { code?: string; status?: number } = new Error(
        `${args.type} '${args.name}' is held by the design codec of package '${holder}': its source file is the sink in development, `
        + 'so its draft is not published. Edit the source, or discard the draft.',
    );
    err.code = 'CODEC_HELD';
    err.status = 409;
    return err;
}
