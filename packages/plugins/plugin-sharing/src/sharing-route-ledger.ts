// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Sharing route ledger — the audited disposition of every HTTP route
 * `registerShareableObjectsRoutes` (`shareable-objects-routes.ts`) mounts.
 *
 * WHY THIS EXISTS. `SharingServicePlugin` reaches for the `http.server`
 * service and registers straight on `IHttpServer`, so the REST ledger does not
 * see this route, the same shape as the messaging, print, storage and settings
 * families. `sharing-route-ledger.conformance.test.ts` fails when the registrar
 * mounts a route with no row here, and when a row names a route it no longer
 * mounts; the dogfood live-mount parity gate reads this ledger beside the
 * others on a real boot. The sharing-rule administration routes
 * (`/api/v1/sharing/rules*`) are not here: `@objectstack/rest` serves them, and
 * they are rows of its ledger. The share-link routes are rows of the
 * dispatcher ledger (`/share-links`).
 *
 * NOT SDK SURFACE. `@objectstack/client` expresses no method for it: the
 * consumer is the console's sharing-rule object picker, over plain HTTP. That
 * is a `server-only` disposition.
 *
 * This module is package-internal (not exported from the index): it is the
 * guard's data, not public API. It stays import-free, so a guard in another
 * package can read it as a relative SOURCE file.
 */

/** Disposition of a single sharing route. Same vocabulary as the REST ledger. */
export type SharingRouteDisposition =
  /** Expressed by the SDK — `client` names the method (dotted path). */
  | 'sdk'
  /** Should be in the SDK and is not — an open, acknowledged gap. */
  | 'gap'
  /** Deliberately not SDK surface. */
  | 'server-only'
  /** Public, unauthenticated browser-facing route. */
  | 'public'
  /** Server and client disagree on the shape — needs reconciliation. */
  | 'mismatch';

export interface SharingRouteLedgerEntry {
  /** `VERB /api/v1/sharing/...` — the full wire path. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  disposition: SharingRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

export const SHARING_ROUTE_LEDGER: readonly SharingRouteLedgerEntry[] = [
  { route: 'GET /api/v1/sharing/shareable-objects', family: 'sharing-shareable-objects', disposition: 'server-only',
    note: "the objects a sharing rule can take effect on, for the console's sharing-rule object picker; sharing-rule administrators only, read-only" },
  // [ADR-0159] The list-folder doors. The folders themselves are written through the generic data door.
  { route: 'GET /api/v1/list-folders', family: 'sharing-list-folders', disposition: 'server-only',
    note: "the caller's folder tree of one object (declared and stored folders with the caller's access and allowed actions), for the console's folder tree; read-only" },
  { route: 'POST /api/v1/list-folders/:id/favorite', family: 'sharing-list-folders', disposition: 'server-only',
    note: "star or unstar a folder for the caller (a per-user preference kept server-side), for the console's folder tree" },
  { route: 'POST /api/v1/list-folders/:id/copy', family: 'sharing-list-folders', disposition: 'server-only',
    note: "copy a folder the caller can read into a private folder the caller owns, for the console's folder context menu" },
  { route: 'DELETE /api/v1/list-folders/:id', family: 'sharing-list-folders', disposition: 'server-only',
    note: "the owner's delete door for a folder and its subtree (the member baseline carries no delete bit); a subtree holding another user's folder is refused naming it" },
  { route: 'DELETE /api/v1/list-folders/:id/grants/:grantId', family: 'sharing-list-folders', disposition: 'server-only',
    note: "the owner's door to withdraw one grant of a folder; its shares are withdrawn with it" },
  // [ADR-0159 D1, D6; FF1c0] A static folder's members, written through these doors (the baseline carries no delete bit; an edit grantee has no row scope).
  { route: 'GET /api/v1/list-folders/:id/members', family: 'sharing-list-folders', disposition: 'server-only',
    note: "a page of a static folder's member record ids, for a reader of the folder; read-only" },
  { route: 'POST /api/v1/list-folders/:id/members', family: 'sharing-list-folders', disposition: 'server-only',
    note: "add records to a static folder (idempotent); edit access to the folder, and the records must be ones the caller can read" },
  { route: 'POST /api/v1/list-folders/:id/members/remove', family: 'sharing-list-folders', disposition: 'server-only',
    note: "remove records from a static folder in one request; edit access to the folder" },
  { route: 'DELETE /api/v1/list-folders/:id/members/:recordId', family: 'sharing-list-folders', disposition: 'server-only',
    note: "remove one record from a static folder; edit access to the folder" },
];
