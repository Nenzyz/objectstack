// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The principal picker of a list folder's access rights (ADR-0159 D1 / M2).
 *
 * A grant names a principal by `(principal_type, principal)`. The vocabulary is
 * the sharing rules' own recipient vocabulary, read from the table the
 * recipient-picker field already uses (`RECIPIENT_RECORD_KINDS`,
 * `RECIPIENT_REGISTRY_KINDS`), so a kind added there reaches this picker too and
 * no second list can drift:
 *
 * - `user`, `team`, `business_unit`, `unit_and_subordinates`: rows of a
 *   directory object, stored by `id`;
 * - `position`: a catalog item, stored by machine `name`.
 *
 * A source the reader cannot read offers no candidates; it is not an error.
 */

import { RECIPIENT_RECORD_KINDS, RECIPIENT_REGISTRY_KINDS, recipientCandidateLabel } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';

/** The principal kinds a grant may name, in the order the picker offers them. */
export const FOLDER_PRINCIPAL_TYPES = ['user', 'team', 'business_unit', 'unit_and_subordinates', 'position'] as const;
export type FolderPrincipalType = (typeof FOLDER_PRINCIPAL_TYPES)[number];

export interface PrincipalCandidate {
  value: string;
  label: string;
}

/** How many directory rows a kind's picker reads (the recipient picker's own bound). */
const CANDIDATE_LIMIT = 500;

export async function loadPrincipalCandidates(
  type: FolderPrincipalType,
  deps: { dataSource: DataSource; ensureMetadataType?: (type: string) => Promise<unknown> },
): Promise<PrincipalCandidate[]> {
  try {
    const record = RECIPIENT_RECORD_KINDS[type];
    if (record) {
      const res = (await deps.dataSource.find(record.object, { $top: CANDIDATE_LIMIT, $orderby: { name: 'asc' } })) as { data?: unknown } | undefined;
      const rows = Array.isArray(res?.data) ? (res.data as Array<Record<string, unknown>>) : [];
      return rows
        .map((r) => ({ value: String(r[record.storeField] ?? ''), label: recipientCandidateLabel(record.labelFields, r) }))
        .filter((c) => c.value);
    }
    const registry = RECIPIENT_REGISTRY_KINDS[type];
    if (registry && deps.ensureMetadataType) {
      const items = await deps.ensureMetadataType(registry.type);
      return (Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [])
        .filter((it) => typeof it?.[registry.storeField] === 'string' && it[registry.storeField])
        .map((it) => ({ value: String(it[registry.storeField]), label: recipientCandidateLabel(registry.labelFields, it) }))
        .sort((a, b) => a.value.localeCompare(b.value));
    }
  } catch {
    // An unreadable source offers no candidates.
  }
  return [];
}
