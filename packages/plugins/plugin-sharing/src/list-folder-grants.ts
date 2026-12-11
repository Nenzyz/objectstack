// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D3] The materialiser of list-folder grants.
 *
 * A `sys_list_folder_grant` names a principal and a level. This module turns
 * each grant into per-user `sys_record_share` rows on the folder, with
 * `source: 'list_folder'` and `source_id: <grant id>`, so the sharing read and
 * write scopes that already enforce shares enforce folders too (ADR-0111 D3:
 * a share widens edit, never delete; D7: no inert grants).
 *
 * ## Why not a sharing rule
 *
 * Carrying a folder grant as one `sys_sharing_rule` per grant would inherit the
 * rule recompute for free and fail on scale: `listRules` reads 1000 rows, every
 * write of a folder evaluates every rule on the object, every rule write
 * rebinds every rule hook, and the orphan sweep revokes `source: 'rule'` rows
 * whose rule is not live. A folder grant therefore has its own source, and the
 * three recompute modules (`recipient-membership-recompute.ts`,
 * `bu-tree-recompute.ts`) take the grants as a second input.
 *
 * ## What it borrows
 *
 * The recipient expansion: {@link FolderGrantExpander} is the rule service's
 * own, so a grant to a position reaches exactly the holders a rule naming the
 * position would (activation gate included), and a unit's subtree is the one
 * the business-unit graph walks.
 *
 * ## Known bounds (stated, not changed here)
 *
 *  - `valid_until` of a position holder passing is not a write, so an expiry is
 *    not event-driven (the same limit rules have; a reconcile or restart
 *    converges it).
 *  - The business-unit re-grant is queued: a user moved INTO a subtree gains
 *    access after the queue drains; the loss of a user moved OUT is immediate.
 *  - One `unit_and_subordinates` grant on a root unit writes one share row per
 *    user per folder. Acceptable for user folders; declared folders are judged
 *    at read time and write no rows (D5).
 *  - The sharing read scope reads a user's grants at `limit: 5000`
 *    (`sharing-service.ts`), per `(object, user)`.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { FolderGrantPrincipal } from './sharing-rule-service.js';
import type { OptionalSharingLogger } from './logger-shapes.js';

export const LIST_FOLDER_OBJECT = 'sys_list_folder';
export const LIST_FOLDER_GRANT_OBJECT = 'sys_list_folder_grant';
export const LIST_FOLDER_SHARE_SOURCE = 'list_folder';

const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] } as unknown as ExecutionContext;

/** One `sys_list_folder_grant` row, as the materialiser reads it. */
export interface FolderGrantRow {
  id: string;
  folder: string;
  organization_id?: string | null;
  principal_type: FolderGrantPrincipal['principal_type'];
  principal: string;
  access: 'read' | 'edit';
}

/** The rule service's recipient expanders, which a folder grant borrows. */
export interface FolderGrantExpander {
  expandFolderPrincipal(principal: FolderGrantPrincipal): Promise<string[]>;
  folderPrincipalReachesUser(principal: FolderGrantPrincipal, userId: string): Promise<boolean>;
}

/** The slice of `SharingService` the materialiser drives. */
export interface FolderGrantSharing {
  grant(
    input: { object: string; recordId: string; recipientType?: 'user'; recipientId: string; accessLevel?: 'read' | 'edit'; source?: any; sourceId?: string },
    context: ExecutionContext,
  ): Promise<unknown>;
  revoke(shareId: string, context: ExecutionContext): Promise<void>;
}

interface MaterialiserEngine {
  find(object: string, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
}

export interface FolderReconcileResult {
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
}

const none = (): FolderReconcileResult => ({ grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0 });

/** The page size of the grant and share reads; a loop pages past it, so no grant is dropped at a cap. */
const PAGE = 500;

export class ListFolderGrantService {
  private readonly engine: MaterialiserEngine;
  private readonly sharing: FolderGrantSharing;
  private readonly expander: FolderGrantExpander;
  private readonly logger?: OptionalSharingLogger;

  constructor(opts: { engine: MaterialiserEngine; sharing: FolderGrantSharing; expander: FolderGrantExpander; logger?: OptionalSharingLogger }) {
    this.engine = opts.engine;
    this.sharing = opts.sharing;
    this.expander = opts.expander;
    this.logger = opts.logger;
  }

  /** Read every row of `where`, paging past the engine's page size: a grant list has no cap. */
  private async readAll(object: string, where: Record<string, unknown>): Promise<any[]> {
    const out: any[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = (await this.engine.find(object, { where, limit: PAGE, offset, orderBy: [{ field: 'id', order: 'asc' }], context: SYSTEM_CTX })) as any[];
      const rows = Array.isArray(page) ? page : [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  private asGrant(row: any): FolderGrantRow {
    return {
      id: String(row.id),
      folder: String(row.folder),
      organization_id: row.organization_id ?? null,
      principal_type: row.principal_type,
      principal: String(row.principal),
      access: row.access === 'edit' ? 'edit' : 'read',
    };
  }

  /** One grant row by id, or `null` when it is gone. */
  async readGrant(grantId: string): Promise<FolderGrantRow | null> {
    const rows = (await this.engine.find(LIST_FOLDER_GRANT_OBJECT, { where: { id: grantId }, limit: 1, context: SYSTEM_CTX })) as any[];
    return rows?.[0] ? this.asGrant(rows[0]) : null;
  }

  /**
   * The grants whose `(principal_type, principal)` names one of `recipients`:
   * the second input of the position/team recompute (D3). Indexed on
   * `(principal_type, principal)`; never a scan of every folder's grants.
   */
  async grantsNaming(principalType: FolderGrantRow['principal_type'], recipients: ReadonlySet<string>): Promise<FolderGrantRow[]> {
    if (recipients.size === 0) return [];
    const rows = await this.readAll(LIST_FOLDER_GRANT_OBJECT, { principal_type: principalType, principal: { $in: [...recipients] } });
    return rows.map((r) => this.asGrant(r));
  }

  /** The grants whose principal reads the business-unit graph (the BU recompute's input). */
  async grantsOfTypes(types: readonly FolderGrantRow['principal_type'][]): Promise<FolderGrantRow[]> {
    const rows = await this.readAll(LIST_FOLDER_GRANT_OBJECT, { principal_type: { $in: [...types] } });
    return rows.map((r) => this.asGrant(r));
  }

  private async folderOwnerAndOrg(folderId: string): Promise<{ owner: string | null; organization_id: string | null } | null> {
    const rows = (await this.engine.find(LIST_FOLDER_OBJECT, { where: { id: folderId }, limit: 1, context: SYSTEM_CTX })) as any[];
    const f = rows?.[0];
    if (!f) return null;
    return { owner: f.owner_id != null ? String(f.owner_id) : null, organization_id: f.organization_id ?? null };
  }

  private async sharesOf(grantId: string): Promise<any[]> {
    return this.readAll('sys_record_share', { source: LIST_FOLDER_SHARE_SOURCE, source_id: grantId });
  }

  /** Reconcile one grant in full: grant the users it reaches, withdraw the rest. */
  async reconcileGrant(grantId: string): Promise<FolderReconcileResult> {
    const grant = await this.readGrant(grantId);
    if (!grant) return this.revokeGrant(grantId);
    return this.reconcileGrantRow(grant);
  }

  async reconcileGrantRow(grant: FolderGrantRow): Promise<FolderReconcileResult> {
    const result = none();
    const folder = await this.folderOwnerAndOrg(grant.folder);
    if (!folder) return this.revokeGrant(grant.id);
    const principal: FolderGrantPrincipal = {
      principal_type: grant.principal_type,
      principal: grant.principal,
      organization_id: grant.organization_id ?? folder.organization_id,
    };
    const desired = new Set((await this.expander.expandFolderPrincipal(principal)).filter((u) => u !== folder.owner));
    const existing = await this.sharesOf(grant.id);
    const have = new Map<string, any>();
    for (const row of existing) {
      const user = String(row.recipient_id);
      if (!desired.has(user) || have.has(user)) {
        await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        result.grantsRevoked += 1;
      } else {
        have.set(user, row);
      }
    }
    for (const user of desired) {
      const row = have.get(user);
      if (row && String(row.access_level) === grant.access && String(row.record_id) === grant.folder) continue;
      await this.sharing.grant(
        { object: LIST_FOLDER_OBJECT, recordId: grant.folder, recipientType: 'user', recipientId: user, accessLevel: grant.access, source: LIST_FOLDER_SHARE_SOURCE, sourceId: grant.id },
        SYSTEM_CTX,
      );
      if (row) result.grantsUpdated += 1;
      else result.grantsCreated += 1;
    }
    return result;
  }

  /**
   * Reconcile one grant for ONE user: the cost the membership recompute
   * documents (an indexed holder check and that user's rows), never the whole
   * expansion.
   */
  async reconcileGrantForUser(grant: FolderGrantRow, userId: string): Promise<FolderReconcileResult> {
    const result = none();
    const folder = await this.folderOwnerAndOrg(grant.folder);
    if (!folder) return result;
    const principal: FolderGrantPrincipal = {
      principal_type: grant.principal_type,
      principal: grant.principal,
      organization_id: grant.organization_id ?? folder.organization_id,
    };
    const reaches = userId !== folder.owner && (await this.expander.folderPrincipalReachesUser(principal, userId));
    const rows = (await this.engine.find('sys_record_share', {
      where: { source: LIST_FOLDER_SHARE_SOURCE, source_id: grant.id, recipient_id: userId },
      limit: 20,
      context: SYSTEM_CTX,
    })) as any[];
    if (!reaches) {
      for (const row of rows ?? []) {
        await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        result.grantsRevoked += 1;
      }
      return result;
    }
    const current = (rows ?? [])[0];
    if (current && String(current.access_level) === grant.access) return result;
    await this.sharing.grant(
      { object: LIST_FOLDER_OBJECT, recordId: grant.folder, recipientType: 'user', recipientId: userId, accessLevel: grant.access, source: LIST_FOLDER_SHARE_SOURCE, sourceId: grant.id },
      SYSTEM_CTX,
    );
    if (current) result.grantsUpdated += 1;
    else result.grantsCreated += 1;
    return result;
  }

  /**
   * The safety half of a business-unit move: withdraw the shares of every user
   * the grant no longer reaches. Synchronous and complete; the re-grant half is
   * queued by the caller.
   */
  async revokeRetired(grant: FolderGrantRow): Promise<number> {
    const folder = await this.folderOwnerAndOrg(grant.folder);
    if (!folder) return (await this.revokeGrant(grant.id)).grantsRevoked;
    const principal: FolderGrantPrincipal = {
      principal_type: grant.principal_type,
      principal: grant.principal,
      organization_id: grant.organization_id ?? folder.organization_id,
    };
    const reached = new Set(await this.expander.expandFolderPrincipal(principal));
    let revoked = 0;
    for (const row of await this.sharesOf(grant.id)) {
      if (!reached.has(String(row.recipient_id))) {
        await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        revoked += 1;
      }
    }
    return revoked;
  }

  /** Withdraw every share a grant materialised. */
  async revokeGrant(grantId: string): Promise<FolderReconcileResult> {
    const result = none();
    for (const row of await this.sharesOf(grantId)) {
      await this.sharing.revoke(String(row.id), SYSTEM_CTX);
      result.grantsRevoked += 1;
    }
    return result;
  }

  /** Withdraw every `list_folder` share of one folder (a folder delete). */
  async revokeFolder(folderId: string): Promise<number> {
    const rows = await this.readAll('sys_record_share', { source: LIST_FOLDER_SHARE_SOURCE, object_name: LIST_FOLDER_OBJECT, record_id: folderId });
    for (const row of rows) await this.sharing.revoke(String(row.id), SYSTEM_CTX);
    return rows.length;
  }

  /**
   * The boot sweep: `list_folder` shares whose `source_id` names no grant. The
   * rule sweep reads `source: 'rule'` only, so this is the one that keeps the
   * new source clean.
   */
  async sweepOrphans(): Promise<number> {
    const shares = await this.readAll('sys_record_share', { source: LIST_FOLDER_SHARE_SOURCE });
    if (shares.length === 0) return 0;
    const ids = [...new Set(shares.map((r) => String(r.source_id)))];
    const live = new Set<string>();
    for (let i = 0; i < ids.length; i += PAGE) {
      const rows = (await this.engine.find(LIST_FOLDER_GRANT_OBJECT, { where: { id: { $in: ids.slice(i, i + PAGE) } }, limit: PAGE, context: SYSTEM_CTX })) as any[];
      for (const r of rows ?? []) live.add(String(r.id));
    }
    let swept = 0;
    for (const row of shares) {
      if (!live.has(String(row.source_id))) {
        await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        swept += 1;
      }
    }
    if (swept > 0) this.logger?.info?.('[list-folder] swept list_folder shares whose grant is gone', { swept });
    return swept;
  }

  /** Boot: reconcile every grant (the backfill beside the rule one). */
  async reconcileAll(): Promise<FolderReconcileResult> {
    const total = none();
    for (const row of await this.readAll(LIST_FOLDER_GRANT_OBJECT, {})) {
      const r = await this.reconcileGrantRow(this.asGrant(row));
      total.grantsCreated += r.grantsCreated;
      total.grantsUpdated += r.grantsUpdated;
      total.grantsRevoked += r.grantsRevoked;
    }
    return total;
  }
}
