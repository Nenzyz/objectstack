// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D1, D6; FF-AC9] What happens to a static folder's member rows when
 * the record they name is deleted.
 *
 * ## The rule
 *
 * A member row says "record R of object O is in folder F". It may outlive the
 * row of R in exactly one case: R sits in the recycle bin, where a restore
 * writes it back under the same id and the folder lists it again. Every other
 * way R can be gone makes the member row meaningless, so it goes:
 *
 *  - a permanent delete (`permanent: true`), a delete by predicate, a delete of
 *    a platform object: none of them writes a recycle-bin entry (`capture.ts`);
 *  - a purge of an entry, emptying an object's bin: the engine removes the entry
 *    and fires no row hook, so the `purge` / `empty` operation is watched here;
 *  - the retention reaper and anything a crash left behind: the boot sweep
 *    ({@link reconcileMembers} over every object that has members).
 *
 * So the ONE question every path asks is "does R still exist, live or in the
 * bin?", answered by {@link reconcileMembers}. An ordinary delete (which enters
 * the bin) runs the same question and finds the entry, so the member stays and
 * the list's own read hides the record: the leaf joins `id` against the live
 * table, so a record that is gone is never listed. A restore brings it back
 * with its membership (FF-AC9).
 *
 * **Limit, stated:** the bin is asked per object, by entry master and by the
 * rows of the entry's snapshot of that object's name. A record deleted as a
 * cascaded detail of a master of ANOTHER object is held by that master's entry,
 * which this question does not list, so a detail's membership is dropped when it
 * is deleted with its master.
 */

import { LIST_FOLDER_MEMBER_OBJECT } from './list-folder-hooks.js';

interface CascadeEngine {
  find(object: string, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
  listRecycleBin?(object: string, options?: any): Promise<{ entries: ReadonlyArray<{ recordId: string; snapshot?: { rows?: ReadonlyArray<{ object: string; id: string }> } }>; hasMore: boolean }>;
}

const PAGE = 1000;
const BIN_PAGE = 200;

/** A system context held inside one organization (when known) — the cascade never crosses the wall. */
function systemOf(organizationId: unknown): any {
  const base = { isSystem: true, positions: [], permissions: [] };
  return organizationId != null && organizationId !== '' ? { ...base, tenantId: String(organizationId) } : base;
}

/** The ids of `object` that a recycle-bin entry still holds (entry master, or a row of its snapshot named `object`). */
async function heldByBin(engine: CascadeEngine, object: string, system: any, wanted: ReadonlySet<string>): Promise<Set<string>> {
  const held = new Set<string>();
  if (typeof engine.listRecycleBin !== 'function' || wanted.size === 0) return held;
  for (let offset = 0; ; offset += BIN_PAGE) {
    const page = await engine.listRecycleBin(object, { context: system, limit: BIN_PAGE, offset });
    for (const entry of page?.entries ?? []) {
      if (wanted.has(entry.recordId)) held.add(entry.recordId);
      for (const row of entry.snapshot?.rows ?? []) if (row.object === object && wanted.has(row.id)) held.add(row.id);
    }
    if (!page?.hasMore) return held;
  }
}

/**
 * Remove the member rows of `object` whose record no longer exists — neither
 * live nor held by the recycle bin. `ids` narrows the question to the records a
 * delete named; absent, every member row of the object is asked about. Returns
 * how many rows it removed. Held inside `organizationId` when known.
 */
export async function reconcileMembers(engine: CascadeEngine, object: string, ids?: readonly string[], organizationId?: unknown): Promise<number> {
  const system = systemOf(organizationId);
  let removed = 0;
  const check = async (candidates: string[]): Promise<void> => {
    if (candidates.length === 0) return;
    const live = (await engine.find(object, { where: { id: { $in: candidates } }, fields: ['id'], limit: candidates.length, context: system })) as any[];
    const alive = new Set((live ?? []).map((r) => String(r.id)));
    const gone = new Set(candidates.filter((c) => !alive.has(c)));
    if (gone.size === 0) return;
    const held = await heldByBin(engine, object, system, gone);
    const doomed = [...gone].filter((g) => !held.has(g));
    if (doomed.length === 0) return;
    await engine.delete(LIST_FOLDER_MEMBER_OBJECT, { where: { object_name: object, record_id: { $in: doomed } }, multi: true, context: system });
    removed += doomed.length;
  };
  if (ids) {
    for (let i = 0; i < ids.length; i += PAGE) await check(ids.slice(i, i + PAGE));
    return removed;
  }
  // Every member row of the object, a page of distinct record ids at a time.
  const seen = new Set<string>();
  for (let offset = 0; ; offset += PAGE) {
    const page = (await engine.find(LIST_FOLDER_MEMBER_OBJECT, { where: { object_name: object }, limit: PAGE, offset, orderBy: [{ field: 'id', order: 'asc' }], context: system })) as any[];
    const rows = Array.isArray(page) ? page : [];
    const fresh = rows.map((r) => String(r.record_id)).filter((x) => !seen.has(x));
    fresh.forEach((x) => seen.add(x));
    await check([...new Set(fresh)]);
    if (rows.length < PAGE) return removed;
  }
}

/** Whether `object` has any member row (one indexed probe): the early-out of every delete. */
export async function hasMembers(engine: CascadeEngine, object: string, organizationId?: unknown): Promise<boolean> {
  const rows = (await engine.find(LIST_FOLDER_MEMBER_OBJECT, { where: { object_name: object }, fields: ['id'], limit: 1, context: systemOf(organizationId) })) as any[];
  return Array.isArray(rows) && rows.length > 0;
}

/**
 * The `purge` / `empty` watcher: after the engine removed bin entries of
 * `object`, the member rows whose records those entries held are reconciled.
 */
export function buildFolderMemberPurgeWatcher(engine: CascadeEngine): (ctx: any, next: () => Promise<void>) => Promise<void> {
  return async function folderMemberPurgeWatcher(ctx, next) {
    await next();
    const op = String(ctx?.operation ?? '');
    if (op !== 'purge' && op !== 'empty') return;
    const object = String(ctx?.object ?? '');
    if (object === '') return;
    try {
      await reconcileMembers(engine, object, undefined, ctx?.context?.tenantId);
    } catch {
      // The boot sweep reclaims what this pass could not: a purge never fails for a folder's sake.
    }
  };
}
