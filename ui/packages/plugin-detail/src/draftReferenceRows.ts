/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0168 D8 — the rows a page predicate reads through while a reference is
 * being edited inline.
 *
 * The saved record carries every readable reference EXPANDED, so
 * `record.stage.code` is one hop. Once the reader picks another stage, the inline
 * draft holds only the picked id, and the hop would fault until the save. This
 * module reads the picked row (one `findOne` per field and id) so the predicate
 * keeps answering from what the reader picked; until the row arrives, or when the
 * read is refused, the hop stays a bare id and faults in the direction the field
 * rules fix (ADR-0137 D3) — never a guess.
 */
import * as React from 'react';
import { referenceTargetOf } from './referencePath';

type Rec = Record<string, unknown>;

/** The picked row of one draft reference, with the id it was read for. */
export type HydratedReferences = Record<string, { id: string; row: Rec }>;

const NONE: HydratedReferences = Object.freeze({}) as HydratedReferences;

const isScalarId = (v: unknown): v is string | number => (typeof v === 'string' && v !== '') || typeof v === 'number';

export function useDraftReferenceRows(args: {
  stored: Rec | null | undefined;
  draft: Rec | null | undefined;
  objectFields: Record<string, any> | undefined;
  dataSource: { findOne?: (object: string, id: string) => Promise<unknown> } | null | undefined;
}): HydratedReferences {
  const { stored, draft, objectFields, dataSource } = args;
  const [rows, setRows] = React.useState<HydratedReferences>(NONE);
  const asked = React.useRef(new Set<string>());

  // The (field, id, target) triples the draft points at that the saved row does not already hold expanded.
  const wanted = React.useMemo(() => {
    const out: Array<{ field: string; id: string; target: string }> = [];
    for (const [field, v] of Object.entries(draft ?? {})) {
      const target = referenceTargetOf(objectFields?.[field]);
      if (!target || !isScalarId(v)) continue;
      const held = stored?.[field];
      if (held && typeof held === 'object' && String((held as Rec).id ?? (held as Rec)._id) === String(v)) continue;
      out.push({ field, id: String(v), target });
    }
    return out;
  }, [draft, stored, objectFields]);

  React.useEffect(() => {
    const findOne = dataSource?.findOne;
    if (!findOne) return;
    let live = true;
    for (const { field, id, target } of wanted) {
      const key = `${field}\u0000${id}`;
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      Promise.resolve(findOne.call(dataSource, target, id))
        .then((row) => {
          if (!live || !row || typeof row !== 'object') return;
          setRows((prev) => ({ ...prev, [field]: { id, row: row as Rec } }));
        })
        .catch(() => {
          // Refused or failed: the hop faults, as for any unreadable reference.
        });
    }
    return () => {
      live = false;
    };
  }, [wanted, dataSource]);

  return rows;
}

/** Context carrying the hydrated rows from `DetailView` to its sections. */
export const DraftReferenceRowsContext = React.createContext<HydratedReferences>(NONE);
