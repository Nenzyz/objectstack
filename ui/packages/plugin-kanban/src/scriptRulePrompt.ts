/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The board's second pre-drop pass (ADR-0160 D4): the object's blocking
 * `script` validation rules whose condition reads THROUGH the lane field
 * (`record.stage.is_final && !record.stage.is_won && !has(record.close_reason)`).
 *
 * The server hydrates such a rule one hop through the reference (#18682); this
 * pass gives the rule the same shape on the client: `record.<groupBy>` is the
 * target lane's referenced row, projected to the columns the condition names.
 * The same evaluator the form and the server share (`evalFieldPredicate`)
 * judges it. A rule that holds AFTER the drop and did not hold BEFORE it
 * prompts for its `fields[0]` when that field is empty, visible, editable and
 * has an edit widget. The server stays the judge.
 *
 * Field-level `requiredWhen` is NOT hydrated through the lookup (Q1).
 */
import { evalFieldPredicate, resolveFieldRuleState, isMissingForRequired } from '@object-ui/core';
import { hasFieldEditWidget } from '@object-ui/fields';
import type { RequiredWhenPromptField } from './requiredWhenPrompt';

export interface ConsideredScriptRule {
  condition: unknown;
  message: string;
  field: string | undefined;
  /** Columns of the referenced row the condition names. */
  columns: string[];
}

const sourceOf = (condition: unknown): string => {
  if (typeof condition === 'string') return condition;
  const s = (condition as { source?: unknown } | null | undefined)?.source;
  return typeof s === 'string' ? s : '';
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The rules the pass considers: active, blocking, on update, reading through `groupBy`. */
export function considerScriptRules(validations: unknown, groupBy: string): ConsideredScriptRule[] {
  if (!Array.isArray(validations)) return [];
  const re = new RegExp(`\\brecord\\.${escapeRe(groupBy)}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g');
  const out: ConsideredScriptRule[] = [];
  for (const rule of validations as Array<Record<string, any>>) {
    if (!rule || rule.type !== 'script') continue;
    if (rule.active === false) continue;
    if ((rule.severity ?? 'error') !== 'error') continue;
    if (Array.isArray(rule.events) && !rule.events.includes('update')) continue;
    const src = sourceOf(rule.condition);
    const columns = [...new Set([...src.matchAll(re)].map((m) => m[1]))];
    if (columns.length === 0) continue;
    out.push({
      condition: rule.condition,
      message: typeof rule.message === 'string' ? rule.message : '',
      field: Array.isArray(rule.fields) && typeof rule.fields[0] === 'string' ? rule.fields[0] : undefined,
      columns,
    });
  }
  return out;
}

const project = (row: Record<string, unknown> | undefined, columns: string[]) => {
  if (!row) return undefined;
  const out: Record<string, unknown> = {};
  for (const c of columns) if (c in row) out[c] = row[c];
  return out;
};

/** Does the rule hold on `record` with `groupBy` hydrated to `row`? Faults count as "no". */
export function scriptRuleHolds(
  rule: ConsideredScriptRule,
  record: Record<string, unknown>,
  groupBy: string,
  row: Record<string, unknown> | undefined,
  scope?: Record<string, unknown>,
): boolean {
  if (!row) return false;
  const hydrated = { ...record, [groupBy]: project(row, rule.columns) };
  return evalFieldPredicate(rule.condition as never, hydrated, false, record, scope);
}

export interface ScriptRulePrompts {
  fields: RequiredWhenPromptField[];
  rules: ConsideredScriptRule[];
}

/**
 * @param record     the stored record, before the drop
 * @param fromRow    the referenced row of the lane the card leaves (undefined from Uncategorized)
 * @param toRow      the target lane's referenced row
 */
export function collectScriptRulePromptFields(opts: {
  validations: unknown;
  objectFields: Record<string, unknown> | null | undefined;
  record: Record<string, unknown> | null | undefined;
  groupBy: string;
  toColumnId: unknown;
  fromRow: Record<string, unknown> | undefined;
  toRow: Record<string, unknown> | undefined;
  scope?: Record<string, unknown>;
}): ScriptRulePrompts {
  const { objectFields, record, groupBy, toRow, fromRow } = opts;
  const rules = considerScriptRules(opts.validations, groupBy);
  if (!objectFields || !record || !toRow || rules.length === 0) return { fields: [], rules: [] };
  const next = { ...record, [groupBy]: opts.toColumnId };
  const fields: RequiredWhenPromptField[] = [];
  const firing: ConsideredScriptRule[] = [];
  for (const rule of rules) {
    if (!scriptRuleHolds(rule, record, groupBy, toRow, opts.scope)) continue;
    if (scriptRuleHolds(rule, record, groupBy, fromRow, opts.scope)) continue;
    firing.push(rule);
    const name = rule.field;
    if (!name || name === groupBy || fields.some((f) => f.name === name)) continue;
    const def = objectFields[name];
    if (!def || typeof def !== 'object') continue;
    const d = def as Record<string, unknown>;
    if (!isMissingForRequired(record[name])) continue;
    const state = resolveFieldRuleState(
      { visibleWhen: d.visibleWhen as never, readonlyWhen: d.readonlyWhen as never },
      next,
      { readonly: d.readonly === true },
      record,
      undefined,
      `field '${name}'`,
    );
    if (!state.visible || state.readonly) continue;
    if (!hasFieldEditWidget(d.type as string | undefined)) continue;
    fields.push({ name, def: { name, ...d } });
  }
  return { fields, rules: firing };
}
