// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6] `FolderMemberIds` — one branded comparand value meaning *"the
 * ids of the records of object `object` that are members of the static list
 * folder `folder`"*.
 *
 * It sits where a list of ids sits, as the comparand of `$in` on `id`:
 *
 * ```ts
 * { id: { $in: FolderMemberIds.of({ object: 'contact', folder: 'f1', reader: 'u1' }) } }
 * ```
 *
 * A driver that evaluates it compiles one statement
 * (`id IN (SELECT record_id FROM sys_list_folder_member WHERE folder = :f AND
 * object_name = :o AND record_id IS NOT NULL AND record_id <> '')`), carrying
 * the outer read's tenant scope on the member table; a driver that cannot
 * evaluate it refuses (ADR-0139 D3's envelope), and never answers a different
 * set. This module declares the value and nothing else.
 *
 * ## No request can spell it
 *
 * No operator joins `VALID_AST_OPERATORS`; the brand is a symbol-keyed,
 * non-enumerable property no JSON document can carry. A request's
 * `{ "$in": { "object": "x", "folder": "f", "reader": "u" } }` is a plain
 * object in a list slot and the comparand-shape door refuses it as a non-list
 * comparand (`INVALID_FILTER` / 400): never dropped, never an empty list.
 * One producer writes it: the list door's `folder=` handling, after its
 * readable-folder check.
 *
 * ## Losing the brand fails closed
 *
 * `Symbol.for` key, non-enumerable / non-writable / non-configurable brand,
 * frozen value, exactly as `./readable-ids.ts`: JSON, structured clone, a wire
 * and an object spread all produce an UNBRANDED copy.
 *
 * ## What it carries
 *
 * The object name, the folder reference (text: a `sys_list_folder` id) and the
 * reader's user id, as ordinary enumerable properties, so two readers' leaves
 * never compare equal. It carries no organization and no access scope: the
 * driver applies the outer read's tenant wall to the member table.
 */

/** The brand key. Exported so a duplicated package copy resolves the same key. */
export const FOLDER_MEMBER_IDS_BRAND: unique symbol = Symbol.for('objectstack.filter.folderMemberIds');

/** A `FolderMemberIds` leaf. Built only by {@link FolderMemberIds.of}. */
export interface FolderMemberIds {
  /** The machine name of the listed object. */
  readonly object: string;
  /** The folder reference (a `sys_list_folder` id). */
  readonly folder: string;
  /** The reading user's id: the caller of the list door. */
  readonly reader: string;
  /** The brand. Non-enumerable at runtime, so a copy of the leaf drops it. */
  readonly [FOLDER_MEMBER_IDS_BRAND]: true;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Is `value` a branded `FolderMemberIds` leaf? Own symbol key only, value
 * `true`; `object`, `folder` and `reader` non-empty strings. Every unbranded
 * copy, `null` and every primitive answer `false`.
 */
export function isFolderMemberIds(value: unknown): value is FolderMemberIds {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!Object.prototype.hasOwnProperty.call(value, FOLDER_MEMBER_IDS_BRAND)) return false;
  if ((value as Record<symbol, unknown>)[FOLDER_MEMBER_IDS_BRAND] !== true) return false;
  const v = value as { object?: unknown; folder?: unknown; reader?: unknown };
  return nonEmptyString(v.object) && nonEmptyString(v.folder) && nonEmptyString(v.reader);
}

/** The `FolderMemberIds` factory. */
export const FolderMemberIds: {
  /**
   * The leaf for the members of `folder` among the records of `object`, read by
   * `reader`.
   * @throws TypeError when any argument is not a non-empty string: a leaf that
   *         names no object, folder or reader can never be evaluated.
   */
  readonly of: (args: { object: string; folder: string; reader: string }) => FolderMemberIds;
} = Object.freeze({
  of(args: { object: string; folder: string; reader: string }): FolderMemberIds {
    for (const key of ['object', 'folder', 'reader'] as const) {
      if (!nonEmptyString(args?.[key])) {
        throw new TypeError(`FolderMemberIds.of() needs a non-empty string for "${key}".`);
      }
    }
    const leaf = { object: args.object, folder: args.folder, reader: args.reader };
    Object.defineProperty(leaf, FOLDER_MEMBER_IDS_BRAND, {
      value: true,
      enumerable: false,
      writable: false,
      configurable: false,
    });
    return Object.freeze(leaf) as FolderMemberIds;
  },
});

/** The object that holds static-folder membership rows. */
export const FOLDER_MEMBER_OBJECT = 'sys_list_folder_member';
