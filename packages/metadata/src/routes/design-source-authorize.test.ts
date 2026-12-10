// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { createDesignSourceAuthorize } from './design-source-authorize.js';

const req = () => new Request('http://localhost/api/v1/dev/design-source/source', { headers: { cookie: 'a=b' } });
const withSession = (session: unknown) => ({ api: { getSession: async () => session } }) as any;

describe('design-source authorize (admin only, fail closed)', () => {
  it('admits a platform admin and a legacy admin role', async () => {
    expect(await createDesignSourceAuthorize(() => withSession({ user: { id: 'u1', isPlatformAdmin: true } }))(req())).toBe('ok');
    expect(await createDesignSourceAuthorize(() => withSession({ user: { id: 'u1', role: 'admin' } }))(req())).toBe('ok');
  });
  it('a signed-in non-admin is forbidden', async () => {
    expect(await createDesignSourceAuthorize(() => withSession({ user: { id: 'u1', role: 'user' } }))(req())).toBe('forbidden');
  });
  it('no session is unauthenticated', async () => {
    expect(await createDesignSourceAuthorize(() => withSession(null))(req())).toBe('unauthenticated');
    expect(await createDesignSourceAuthorize(() => withSession({ user: {} }))(req())).toBe('unauthenticated');
  });
  it('no auth service, or one that throws, never opens the door', async () => {
    expect(await createDesignSourceAuthorize(() => undefined)(req())).toBe('unauthenticated'); // ADR-0138 D2: anonymous is 401, never 403
    expect(await createDesignSourceAuthorize(() => ({ api: { getSession: async () => { throw new Error('x'); } } }) as any)(req())).toBe('unauthenticated');
  });
});
