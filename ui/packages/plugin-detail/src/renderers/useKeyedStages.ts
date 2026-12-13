/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Lookup-keyed stages for `record:path` (ADR-0160 D1): when `statusField` is a
 * reference and the block names a `stageKey`, `stages[].value` holds values of
 * that key field of the referenced object. This hook resolves the listed keys
 * to the organization's record ids with ONE read through the record context's
 * data source (so the organization wall and the reader's permissions apply as
 * for any lookup read), plus the record's current stage row in the same read.
 */

import React from 'react';
import { resolveKeyedRows, type KeyedRow } from '@object-ui/core';

export type KeyedStagesStatus = 'off' | 'loading' | 'ready' | 'error';

export interface KeyedStagesState {
  status: KeyedStagesStatus;
  /** The listed keys' rows in this organization, by key. */
  byKey: ReadonlyMap<string, KeyedRow>;
  /** The record's current stage row, when it was found. */
  current?: KeyedRow;
}

const EMPTY: ReadonlyMap<string, KeyedRow> = new Map();

/** The referenced object of a reference field definition. */
export function referenceTargetOf(fieldDef: unknown): string | undefined {
  const f = fieldDef as Record<string, unknown> | null | undefined;
  const t = f?.reference ?? f?.reference_to ?? f?.referenceTo;
  return typeof t === 'string' && t ? t : undefined;
}

export const isReferenceField = (fieldDef: unknown): boolean => {
  const type = (fieldDef as { type?: unknown } | null | undefined)?.type;
  return type === 'lookup' || type === 'master_detail';
};

export function useKeyedStages(opts: {
  enabled: boolean;
  dataSource: unknown;
  object: string | undefined;
  keyField: string | undefined;
  keys: readonly string[];
  currentId: string | undefined;
}): KeyedStagesState {
  const { enabled, dataSource, object, keyField, keys, currentId } = opts;
  const active = enabled && !!dataSource && !!object && !!keyField;
  const signature = JSON.stringify([object, keyField, keys, currentId ?? null]);
  const [state, setState] = React.useState<{ signature: string; value: KeyedStagesState } | null>(null);

  React.useEffect(() => {
    if (!active) return;
    let cancelled = false;
    resolveKeyedRows(dataSource, { object: object!, keyField: keyField!, keys, currentId })
      .then((rows) => {
        if (!cancelled) setState({ signature, value: { status: 'ready', byKey: rows.byKey, current: rows.current } });
      })
      .catch(() => {
        if (!cancelled) setState({ signature, value: { status: 'error', byKey: EMPTY } });
      });
    return () => {
      cancelled = true;
    };
    // `keys` is covered by `signature`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, dataSource, signature]);

  if (!active) return { status: 'off', byKey: EMPTY };
  if (!state) return { status: 'loading', byKey: EMPTY };
  if (state.signature !== signature) {
    // The record moved to another stage (a press, a refresh): keep drawing the
    // last answer for the listed keys while the new read is in flight, so the
    // rail does not blink into a placeholder.
    return state.value.status === 'ready'
      ? { status: 'ready', byKey: state.value.byKey }
      : { status: 'loading', byKey: EMPTY };
  }
  return state.value;
}
