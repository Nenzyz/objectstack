/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D8 — the conditional state of a `record:details` cell, in one place.
 *
 * A cell's state is the AND / OR of two layers, asked of the SAME record (the
 * saved row merged with the inline draft, so a change in an input re-decides
 * the rules at once):
 *
 *  - the PAGE entry's `visibleWhen` / `readonlyWhen` / `requiredWhen`, evaluated
 *    in the page-component environment (`record` expanded, so `record.stage.code`
 *    is a one-hop contract read; `current_user`; `page.<var>`);
 *  - the OBJECT field's own `visibleWhen` / `readonlyWhen` / `requiredWhen`,
 *    evaluated as the record form evaluates them (own columns, references
 *    collapsed to their keys). Inline edit used to ignore all three; ADR-0124 D6
 *    makes the courtesy layer required where the object declares it.
 *
 * `visible` is AND, `readonly` and `required` are OR. Fault directions are the
 * field rules' (ADR-0137 D3): a `visibleWhen` that cannot be evaluated SHOWS the
 * cell; `readonlyWhen` / `requiredWhen` that cannot leave it editable / optional.
 *
 * ⛔ Not a validator: the server stays the validation authority. The `required`
 * answer draws a marker and, through `requiredFieldErrors`, stops the inline save
 * before the write; it never replaces the object's own rule.
 */
import {
  pageConditionRecord,
  pageConditionScope,
  resolveFieldRuleState,
  resolvePageEntryState,
  toPredicateRecord,
  type FieldRulePredicate,
} from '@object-ui/core';
import { hasCellValue } from './emptiness';
import { referenceTargetOf } from './referencePath';
import type { HydratedReferences } from './draftReferenceRows';

type Rec = Record<string, unknown>;

/** What a cell's conditions decided. */
export interface CellConditionState {
  visible: boolean;
  readonly: boolean;
  required: boolean;
}

export interface ConditionInputs {
  /** The record as the cells read it: the saved row merged with the inline draft. */
  data: Rec | null | undefined;
  /** The object definition (`fields` carries the object-level rules). */
  objectSchema: { fields?: Record<string, any> } | null | undefined;
  /** The host predicate scope (`usePredicateScope()`). */
  predicateScope: Rec | undefined;
  /** The page variables (`usePageVariables().variables`). */
  pageVariables: unknown;
  /** Locator for one-time fault warnings. */
  where: string;
  /** The picked rows of references the inline draft changed (`useDraftReferenceRows`). */
  hydratedReferences?: HydratedReferences;
}

const sourceOf = (pred: unknown): string =>
  typeof pred === 'string' ? pred : pred && typeof pred === 'object' && typeof (pred as { source?: unknown }).source === 'string' ? (pred as { source: string }).source : '';

/**
 * The record a page predicate set reads (ADR-0168 D8), with each single-value
 * reference made readable for one hop:
 *  - a draft id the reader picked reads as the hydrated row;
 *  - an EMPTY reference whose hop a predicate reads without a null test reads as
 *    a row of nulls, so `record.stage.code == 'lost'` is false rather than a fault;
 *  - a predicate that tests the reference itself (`record.stage != null && …`,
 *    `record.stage == null`) keeps it null.
 */
export function pageRecordFor(
  data: Rec | null | undefined,
  objectFields: Record<string, any> | undefined,
  preds: ReadonlyArray<unknown>,
  hydrated?: HydratedReferences,
): Rec {
  const adapted: Rec = { ...(data ?? {}) };
  const sources = preds.map(sourceOf).filter(Boolean);
  for (const [name, def] of Object.entries(objectFields ?? {})) {
    if (!referenceTargetOf(def)) continue;
    const v = adapted[name];
    if (v != null && v !== '') {
      const h = hydrated?.[name];
      if (typeof v !== 'object' && h && h.id === String(v)) adapted[name] = h.row;
      continue;
    }
    const hops = new Set<string>();
    let guarded = false;
    const guard = new RegExp(`record\\.${name}\\s*[!=]=\\s*null|null\\s*[!=]=\\s*record\\.${name}\\b`);
    const hop = new RegExp(`record\\.${name}\\.([A-Za-z_]\\w*)`, 'g');
    for (const src of sources) {
      if (guard.test(src)) guarded = true;
      for (const m of src.matchAll(hop)) hops.add(m[1]);
    }
    if (!guarded && hops.size > 0) adapted[name] = Object.fromEntries([...hops].map((h) => [h, null]));
  }
  return pageConditionRecord(adapted, objectFields);
}

const PAGE_KEYS = ['visibleWhen', 'readonlyWhen', 'requiredWhen'] as const;

/** Does this cell declare, or sit on an object field that declares, any rule? */
function declaresRules(field: Rec, objDef: Rec | undefined): boolean {
  return PAGE_KEYS.some((k) => field[k] != null) || PAGE_KEYS.some((k) => objDef?.[k] != null);
}

/**
 * The state of every cell that declares a rule (a cell with none is absent from
 * the map, and is drawn exactly as before).
 *
 * @param editing  The object `visibleWhen` hides an INPUT, not a value: it is
 *                 applied while editing only, so a read page keeps showing what
 *                 it showed before this decision.
 */
export function resolveCellConditions(
  fields: ReadonlyArray<Rec>,
  inputs: ConditionInputs,
  editing: boolean,
): Map<string, CellConditionState> {
  const out = new Map<string, CellConditionState>();
  const objFields = inputs.objectSchema?.fields;
  let pageScope: Rec | undefined;
  let objRec: Rec | undefined;
  for (const field of fields) {
    const name = field?.name;
    if (typeof name !== 'string') continue;
    const objDef = objFields?.[name] as Rec | undefined;
    if (!declaresRules(field, objDef)) continue;
    let visible = true;
    let readonly = false;
    let required = false;
    if (PAGE_KEYS.some((k) => field[k] != null)) {
      const pageRec = pageRecordFor(
        inputs.data,
        objFields,
        PAGE_KEYS.map((k) => field[k]),
        inputs.hydratedReferences,
      );
      pageScope ??= pageConditionScope(inputs.predicateScope, inputs.pageVariables);
      const page = resolvePageEntryState(
        {
          visibleWhen: field.visibleWhen as FieldRulePredicate | undefined,
          readonlyWhen: field.readonlyWhen as FieldRulePredicate | undefined,
          requiredWhen: field.requiredWhen as FieldRulePredicate | undefined,
        },
        pageRec,
        pageScope,
        `entry '${name}' of record:details (${inputs.where})`,
      );
      visible = page.visible;
      readonly = page.readonly;
      required = page.required;
    }
    if (PAGE_KEYS.some((k) => objDef?.[k] != null)) {
      objRec ??= toPredicateRecord(inputs.data ?? {}, objFields) as Rec;
      const obj = resolveFieldRuleState(
        {
          visibleWhen: objDef?.visibleWhen as FieldRulePredicate | undefined,
          readonlyWhen: objDef?.readonlyWhen as FieldRulePredicate | undefined,
          requiredWhen: objDef?.requiredWhen as FieldRulePredicate | undefined,
        },
        objRec,
        {},
        undefined,
        inputs.predicateScope,
        `field '${name}' on ${inputs.where}`,
      );
      visible = visible && (editing ? obj.visible : true);
      readonly = readonly || obj.readonly;
      required = required || obj.required;
    }
    out.set(name, { visible, readonly, required });
  }
  return out;
}

/**
 * The fields of `sections` the inline save must refuse, as `{ field: message }`
 * (AC-C3, AC-C5): a visible, editable cell whose `required` verdict holds on the
 * merged record and whose value is missing there.
 *
 * The OBJECT's `requiredWhen` is a transition gate on an update (ADR-0113): a
 * stored row that already violates it rests under the rule, and a write that
 * leaves it so is not refused by it (`requiredWhenRestsOnStoredRecord`). The
 * page entry's `requiredWhen` is the page's own courtesy and has no stored-row
 * relaxation: it refuses while it holds and the value is missing.
 */
export function requiredFieldErrors(args: {
  fields: ReadonlyArray<Rec>;
  merged: Rec;
  stored: Rec;
  objectSchema: { fields?: Record<string, any> } | null | undefined;
  predicateScope: Rec | undefined;
  pageVariables: unknown;
  label: (name: string) => string;
  /** The picked rows of references the inline draft changed. */
  hydratedReferences?: HydratedReferences;
  message: (label: string) => string;
  where: string;
}): Record<string, string> {
  const objFields = args.objectSchema?.fields;
  const pageScope = pageConditionScope(args.predicateScope, args.pageVariables);
  const objRec = toPredicateRecord(args.merged, objFields) as Rec;
  const storedRec = toPredicateRecord(args.stored, objFields) as Rec;
  const errors: Record<string, string> = {};
  for (const field of args.fields) {
    const name = field?.name;
    if (typeof name !== 'string' || name.includes('.')) continue;
    const objDef = objFields?.[name] as Rec | undefined;
    if (field.requiredWhen == null && objDef?.requiredWhen == null) continue;
    if (hasCellValue(args.merged[name])) continue;
    const where = `entry '${name}' of record:details (${args.where})`;
    const pageRec = pageRecordFor(args.merged, objFields, PAGE_KEYS.map((k) => field[k]), args.hydratedReferences);
    const page = resolvePageEntryState(
      {
        visibleWhen: field.visibleWhen as FieldRulePredicate | undefined,
        readonlyWhen: field.readonlyWhen as FieldRulePredicate | undefined,
        requiredWhen: field.requiredWhen as FieldRulePredicate | undefined,
      },
      pageRec,
      pageScope,
      where,
    );
    const obj = objDef && PAGE_KEYS.some((k) => objDef[k] != null)
      ? resolveFieldRuleState(
          {
            visibleWhen: objDef.visibleWhen as FieldRulePredicate | undefined,
            readonlyWhen: objDef.readonlyWhen as FieldRulePredicate | undefined,
            requiredWhen: objDef.requiredWhen as FieldRulePredicate | undefined,
          },
          objRec,
          { name },
          storedRec,
          args.predicateScope,
          `field '${name}' on ${args.where}`,
        )
      : { visible: true, readonly: false, required: false };
    const visible = page.visible && obj.visible;
    const readonly = page.readonly || obj.readonly || objDef?.readonly === true;
    if (!visible || readonly) continue;
    if (page.required || obj.required) errors[name] = args.message(args.label(name));
  }
  return errors;
}
