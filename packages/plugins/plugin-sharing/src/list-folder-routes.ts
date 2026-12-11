// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
  evaluateAuthGate,
  isApiKeyLifecycleRefusalError,
  isAuthzStoreUnavailableError,
  shouldDenyAnonymous,
  type RequestAuthService,
  type TenancyServiceResolver,
} from '@objectstack/core';
import type { ErrorCode } from '@objectstack/spec/api';
import type { IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { sendError, sendOk, sendServerFault } from '@objectstack/types';
import { resolveCaller } from './shareable-objects-routes.js';
import { ListFolderRefusal, type ListFolderService } from './list-folder-service.js';

/**
 * [ADR-0159 D2, D10] The list-folder doors. The folders themselves are rows of
 * `sys_list_folder` / `sys_list_folder_grant` and are written through the
 * generic data door (create, rename, re-filter, move, delete, grants); what the
 * data door cannot answer is mounted here:
 *
 *  - `GET  /api/v1/list-folders?object=<name>` — the caller's tree of one
 *    object: the declared folders its packages ship and the user folders it can
 *    read, as one flat list nested by `parent`, each with the caller's access
 *    and the actions that access allows.
 *  - `POST /api/v1/list-folders/:id/favorite` — `{ starred: boolean }`: star or
 *    unstar for the caller, kept server-side so it follows the user.
 *  - `POST /api/v1/list-folders/:id/copy` — `{ label?: string }`: a private
 *    folder the caller owns, with no grants.
 *  - `DELETE /api/v1/list-folders/:id` and `.../grants/:grantId` — the owner's
 *    delete doors. The member baseline carries no delete bit (the `everyone`
 *    anchor never does, ADR-0090 D5), so a folder and a grant are deleted here:
 *    the authorization is structural (the folder's owner, or a
 *    `manage_list_folders` holder), and a subtree holding someone else's folder
 *    is refused naming it.
 *  - `GET /api/v1/list-folders/:id/members?limit&offset` — a page of a static
 *    folder's member record ids (a reader of the folder).
 *  - `POST /api/v1/list-folders/:id/members` — `{ record_ids: string[] }`: add
 *    records to a static folder; idempotent (adding twice keeps one membership).
 *    `POST .../members/remove` (same body) and `DELETE .../members/:recordId`
 *    remove them. Membership edits need `edit` on the folder (its owner, or an
 *    `edit` grantee): a read-only grantee is refused 403, a folder the caller
 *    cannot read is 404, a dynamic folder 400 (FF-AC9).
 *
 * Who may ask: any signed-in caller who can read the object (the tree names
 * only folders the caller may read; a folder is no wider than the object's own
 * list). Anonymous is `UNAUTHENTICATED` / 401. The closed query set of the list
 * is `object`; the two POSTs take none. A folder the caller cannot read is 404,
 * the answer of an id that does not exist.
 */

export const LIST_FOLDERS_ROUTE = '/api/v1/list-folders';
export const LIST_FOLDER_FAVORITE_ROUTE = '/api/v1/list-folders/:id/favorite';
export const LIST_FOLDER_COPY_ROUTE = '/api/v1/list-folders/:id/copy';
export const LIST_FOLDER_DELETE_ROUTE = '/api/v1/list-folders/:id';
export const LIST_FOLDER_GRANT_DELETE_ROUTE = '/api/v1/list-folders/:id/grants/:grantId';
export const LIST_FOLDER_MEMBERS_ROUTE = '/api/v1/list-folders/:id/members';
export const LIST_FOLDER_MEMBERS_REMOVE_ROUTE = '/api/v1/list-folders/:id/members/remove';
export const LIST_FOLDER_MEMBER_DELETE_ROUTE = '/api/v1/list-folders/:id/members/:recordId';

export interface ListFolderRoutesDeps {
  getEngine(): unknown;
  getAuth(): RequestAuthService | undefined;
  tenancy: TenancyServiceResolver | undefined;
  getService(): ListFolderService | undefined;
}

export function registerListFolderRoutes(http: IHttpServer, deps: ListFolderRoutesDeps): void {
  http.get(LIST_FOLDERS_ROUTE, (req, res) => handle(req, res, deps, 'list'));
  http.post(LIST_FOLDER_FAVORITE_ROUTE, (req, res) => handle(req, res, deps, 'favorite'));
  http.post(LIST_FOLDER_COPY_ROUTE, (req, res) => handle(req, res, deps, 'copy'));
  http.delete(LIST_FOLDER_DELETE_ROUTE, (req, res) => handle(req, res, deps, 'delete'));
  http.delete(LIST_FOLDER_GRANT_DELETE_ROUTE, (req, res) => handle(req, res, deps, 'delete_grant'));
  http.get(LIST_FOLDER_MEMBERS_ROUTE, (req, res) => handle(req, res, deps, 'members_list'));
  http.post(LIST_FOLDER_MEMBERS_ROUTE, (req, res) => handle(req, res, deps, 'members_add'));
  http.post(LIST_FOLDER_MEMBERS_REMOVE_ROUTE, (req, res) => handle(req, res, deps, 'members_remove'));
  http.delete(LIST_FOLDER_MEMBER_DELETE_ROUTE, (req, res) => handle(req, res, deps, 'member_delete'));
}

type Verb = 'list' | 'favorite' | 'copy' | 'delete' | 'delete_grant' | 'members_list' | 'members_add' | 'members_remove' | 'member_delete';

async function caller(req: IHttpRequest, res: IHttpResponse, deps: ListFolderRoutesDeps, path: string): Promise<ExecutionContext | undefined> {
  let context: ExecutionContext | undefined;
  try {
    context = await resolveCaller(req, deps);
  } catch (err) {
    if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
      sendError(res, err.status, err.code, err.message);
      return undefined;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The caller of this request could not be resolved.', err, { method: req.method, path });
    return undefined;
  }
  const gate = evaluateAuthGate(context, '');
  if (gate) {
    sendError(res, 403, gate.code as ErrorCode, gate.message);
    return undefined;
  }
  if (!context || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
    sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
    return undefined;
  }
  return context;
}

async function handle(req: IHttpRequest, res: IHttpResponse, deps: ListFolderRoutesDeps, verb: Verb): Promise<void> {
  const path = ({
    list: LIST_FOLDERS_ROUTE, favorite: LIST_FOLDER_FAVORITE_ROUTE, copy: LIST_FOLDER_COPY_ROUTE, delete: LIST_FOLDER_DELETE_ROUTE,
    delete_grant: LIST_FOLDER_GRANT_DELETE_ROUTE, members_list: LIST_FOLDER_MEMBERS_ROUTE, members_add: LIST_FOLDER_MEMBERS_ROUTE,
    members_remove: LIST_FOLDER_MEMBERS_REMOVE_ROUTE, member_delete: LIST_FOLDER_MEMBER_DELETE_ROUTE,
  } as const)[verb];
  const context = await caller(req, res, deps, path);
  if (!context) return;

  // The closed query set: `object` on the list, none on the POSTs.
  const allowed = verb === 'list' ? ['object'] : verb === 'members_list' ? ['limit', 'offset'] : [];
  const unknown = Object.keys(req.query ?? {}).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    sendError(res, 400, 'VALIDATION_ERROR', `This door takes ${allowed.length ? `the query parameter ${allowed.map((a) => `'${a}'`).join(', ')}` : 'no query parameter'}, and this request carries ${unknown.map((q) => `'${q}'`).join(', ')}.`);
    return;
  }

  const service = deps.getService();
  if (!service) {
    sendError(res, 501, 'NOT_IMPLEMENTED', 'List folders are not running on this deployment (record-sharing enforcement is off or did not start).');
    return;
  }

  try {
    if (verb === 'list') {
      const object = typeof req.query?.object === 'string' ? req.query.object : '';
      if (!object) {
        sendError(res, 400, 'VALIDATION_ERROR', "The folder list needs the object it lists: ?object=<object name>.");
        return;
      }
      await assertReadable(deps, object, context);
      sendOk(res, { folders: await service.list(object, context) });
      return;
    }
    const id = String((req.params as Record<string, string> | undefined)?.id ?? '');
    if (verb === 'delete') {
      await service.deleteFolder(id, context);
      sendOk(res, { id, deleted: true });
      return;
    }
    if (verb === 'delete_grant') {
      const grantId = String((req.params as Record<string, string> | undefined)?.grantId ?? '');
      await service.deleteGrant(id, grantId, context);
      sendOk(res, { id: grantId, deleted: true });
      return;
    }
    if (verb === 'members_list') {
      const num = (v: unknown): number | undefined => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined);
      sendOk(res, await service.listMembers(id, { limit: num(req.query?.limit), offset: num(req.query?.offset) }, context));
      return;
    }
    if (verb === 'members_add' || verb === 'members_remove') {
      const ids = ((req.body ?? {}) as Record<string, unknown>).record_ids;
      sendOk(res, verb === 'members_add' ? await service.addMembers(id, ids, context) : await service.removeMembers(id, ids, context));
      return;
    }
    if (verb === 'member_delete') {
      const recordId = String((req.params as Record<string, string> | undefined)?.recordId ?? '');
      sendOk(res, await service.removeMembers(id, recordId === '' ? [] : [recordId], context));
      return;
    }
    const folder = await service.get(id, context);
    if (!folder) {
      sendError(res, 404, 'NOT_FOUND', `The folder '${id}' was not found.`);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (verb === 'favorite') {
      if (typeof body.starred !== 'boolean') {
        sendError(res, 400, 'VALIDATION_ERROR', "Send { \"starred\": true } or { \"starred\": false }.");
        return;
      }
      await service.setFavorite(folder.object_name, id, body.starred, context);
      sendOk(res, { id, starred: body.starred });
      return;
    }
    const label = body.label;
    if (label !== undefined && (typeof label !== 'string' || label.trim() === '')) {
      sendError(res, 400, 'VALIDATION_ERROR', 'The copy\'s label, when sent, is a non-empty string.');
      return;
    }
    const copy = await service.copy(id, typeof label === 'string' ? label : undefined, context);
    sendOk(res, copy, 201);
  } catch (err: any) {
    if (err instanceof ListFolderRefusal) {
      sendError(res, err.status, err.code as ErrorCode, err.message);
      return;
    }
    if (err?.code === 'PERMISSION_DENIED' || /^PERMISSION_DENIED/.test(String(err?.message))) {
      sendError(res, 403, 'PERMISSION_DENIED', String(err.message).replace(/^PERMISSION_DENIED:\s*/, ''));
      return;
    }
    if (err?.code === 'VALIDATION_FAILED') {
      sendError(res, 400, 'VALIDATION_ERROR', String(err.message));
      return;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The list folders could not be served.', err, { method: req.method, path });
  }
}

/** The tree names nothing the caller could not list: a caller who cannot read the object gets its refusal. */
async function assertReadable(deps: ListFolderRoutesDeps, object: string, context: ExecutionContext): Promise<void> {
  const engine = deps.getEngine() as { count?: (o: string, opts?: any) => Promise<unknown> } | undefined;
  if (!engine || typeof engine.count !== 'function') return;
  await engine.count(object, { where: { id: '__list_folders_probe__' }, context });
}
