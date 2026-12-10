// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `design-codec` kernel service (ADR-0157): where a package's design codec
 * registers and where the dev-only `design-source` doors look it up.
 */

import type { IDesignCodec, IDesignCodecRegistry } from '@objectstack/spec/contracts';

export function createDesignCodecRegistry(): IDesignCodecRegistry {
    const codecs = new Set<IDesignCodec>();

    const resolve = (packageId: string, type: string): IDesignCodec | undefined => {
        for (const c of codecs) if (c.packageId === packageId && c.metadataTypes.includes(type)) return c;
        return undefined;
    };

    return {
        register(codec) {
            if (!codec.packageId) throw new Error('design codec: `packageId` is required');
            if (!codec.metadataTypes?.length) throw new Error(`design codec for '${codec.packageId}': \`metadataTypes\` is empty`);
            for (const type of codec.metadataTypes) {
                if (resolve(codec.packageId, type)) {
                    throw new Error(`design codec for '${codec.packageId}': a codec already serves type '${type}'`);
                }
            }
            codecs.add(codec);
            return () => { codecs.delete(codec); };
        },
        resolve,
        forPackage(packageId) {
            for (const c of codecs) if (c.packageId === packageId) return c;
            return undefined;
        },
        list: () => [...codecs],
    };
}
