// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may call the dev-only design-source doors (ADR-0157): a platform administrator.
 *
 * The doors sit on the host's raw app handle, outside the REST auth seam, and they write source files, so
 * the check is made here, from the auth service's in-process session read. The admin test is the platform
 * one (`isPlatformAdmin`, or better-auth's legacy `role: 'admin'`). Every failure to know who is calling
 * (no auth service, no session API, a throw) refuses; none opens the door.
 */

import type { IAuthService } from '@objectstack/spec/contracts';
import { inProcessSessionReadInput } from '@objectstack/types';
import type { DesignSourceAuthorization } from './design-source-routes.js';

export function createDesignSourceAuthorize(
    getAuthService: () => IAuthService | undefined,
): (request: Request) => Promise<DesignSourceAuthorization> {
    return async (request) => {
        const auth = getAuthService();
        if (!auth) return 'unauthenticated';
        let session: { user?: { id?: string; isPlatformAdmin?: boolean; role?: string | null } } | null | undefined;
        try {
            let api = auth.api;
            if (!api && typeof auth.getApi === 'function') api = await auth.getApi();
            if (!api?.getSession) return 'unauthenticated';
            session = await api.getSession(inProcessSessionReadInput(request.headers));
        } catch {
            return 'unauthenticated';
        }
        const user = session?.user;
        if (!user?.id) return 'unauthenticated';
        return user.isPlatformAdmin === true || user.role === 'admin' ? 'ok' : 'forbidden';
    };
}
