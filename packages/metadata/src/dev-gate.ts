// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one decision behind every development-only door (commit f4e7ae5c7, ADR-0157): is this process running
 * an explicit `NODE_ENV=development` posture? Only that literal spelling (trimmed, case-insensitive) opens a
 * door; unset reads as production (the maintainer's 2026-08-06 ruling, #5673), and `test`, `staging`, `qa`,
 * `dev` are all closed. See `routes/hmr-routes.ts` for why a GATE reads the variable directly rather than
 * through `resolveDiscoveryEnvironment`.
 *
 * Lives in its own module so a consumer outside the route registrars (the metadata protocol's publish gate,
 * ADR-0157 D1) asks the SAME question, not a copy of it.
 *
 * @param env Injectable for tests; defaults to the live process environment.
 */
export function isDevMetadataEndpointEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (env.NODE_ENV ?? '').trim().toLowerCase() === 'development';
}
