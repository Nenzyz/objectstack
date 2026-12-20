/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:path`'s stage press, behind the block's `allowStageChange` opt-in
 * (`RecordPathProps.allowStageChange`, objectstack#28061).
 *
 * The path stays a readout unless three things hold: the author set
 * `allowStageChange: true`, the record is stored and its data source can update
 * it, and the reader may edit `statusField` on THIS record. The last is the
 * question the record page's other in-place editors ask of a field
 * (`HeaderHighlight`, `DetailSection`): the page's edit session may edit the
 * record (`useInlineEdit().canEdit`, the page host's record-level verdict), the
 * field is not read-only or computed, and the caller's `recordEdit` field grant
 * holds — row-scoped when the block sits inside `RecordFieldAccessForRecord`,
 * which `RecordPathRenderer` mounts for exactly this. While the edit session
 * holds a draft the path is a readout again: that draft's Save is the record's
 * one pending write.
 *
 * A press asks for confirmation, then writes `{ [statusField]: value }` through
 * `updateVia`, the update path `InlineEditSaveBar` uses, with the record's
 * `updated_at` as the `ifMatch` concurrency token, and re-reads the record.
 *
 * Which moves are legal is the SERVER's call: the object's `state_machine`
 * rule (ADR-0020), required fields and edit rights are judged on the write. A
 * refusal is shown in place, under the rail — the server's own sentences
 * first, a fixed line only when it sent none.
 *
 * What the path OFFERS follows the same machine the record form, the grid's
 * inline editor and the board read (`stateMachineNextValues`): a stage the
 * field's blocking `state_machine` rule cannot reach from the STORED value is
 * drawn as a readout, not a button, so the press never promises a move the
 * server is bound to refuse. The default record page turns this block's press
 * on (objectstack#30075), which is why an always-refused button would reach
 * every app with a machine on its stage field. A field without such a rule
 * offers every stage, and the server still judges each write.
 */

import React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { resolveFieldAffordance, stateMachineNextValues } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import {
  declaredUserMessage,
  delegationScopeMessage,
  extractFieldErrors,
  extractWriteErrorMessage,
  isExternalWriteRefusal,
  isPermissionError,
  useInlineEdit,
  useRecordContext,
  useSafeFieldLabel,
} from '@object-ui/react';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { isComputedDetailField } from '../fieldEnrichment';
import { NON_EDITABLE_SYSTEM_FIELDS } from '../systemFields';
import { updateVia } from '../InlineEditSaveBar';
import { isConcurrentUpdateError } from '../ConcurrentUpdateDialog';
import { useDetailTranslation } from '../useDetailTranslation';

/** The field a server refusal names when its rule declares no field. */
const RECORD_LEVEL_FIELD = '_record';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * The lines a refused stage write shows, in the order a reader needs them.
 *
 *   1. A 409 `CONCURRENT_UPDATE`: the record moved under the reader. The record
 *      is re-read, so the line says so rather than repeating a server string.
 *   2. Text the producer marked for the end user (`userMessage`), verbatim.
 *   3. A field-scoped refusal (`VALIDATION_FAILED` with `fields[]`, which is
 *      how an illegal `state_machine` transition and a missing required field
 *      arrive): one line per entry. An entry about `statusField` itself, or an
 *      object-level `_record` entry, reads alone; any other field is prefixed
 *      with its label, since the reader cannot see that field on the path.
 *   4. A write the object's external datasource does not admit
 *      (`EXTERNAL_WRITE_FORBIDDEN`, ADR-0015): the read-only line. No
 *      permission lifts it, so it is asked before the permission check.
 *   5. A permission refusal: the delegated-admin scope reason when there is
 *      one, else a fixed line — a raw 403 string is never shown.
 *   6. Anything else: the server's message, else a fixed line.
 */
export function stageRefusalLines(
  err: unknown,
  statusField: string,
  labelOf: (field: string) => string,
  t: Translate,
): string[] {
  if (isConcurrentUpdateError(err)) return [t('detail.pathStageChangeConflict')];
  const declared = declaredUserMessage(err);
  if (declared) return [declared];
  const fieldLines = (extractFieldErrors(err) ?? [])
    .filter((e) => !!e.message)
    .map((e) =>
      e.field === statusField || e.field === RECORD_LEVEL_FIELD ? e.message : `${labelOf(e.field)}: ${e.message}`,
    );
  if (fieldLines.length > 0) return fieldLines;
  if (isExternalWriteRefusal(err)) return [t('form.readOnlyExternalSource')];
  if (isPermissionError(err)) return [delegationScopeMessage(err) ?? t('detail.pathStageChangeDenied')];
  return [extractWriteErrorMessage(err) ?? t('detail.pathStageChangeFailed')];
}

/** The members of an object definition's field entry this module reads. */
type FieldDef = { type?: unknown; readonly?: unknown; label?: unknown };

const fieldDefOf = (objectSchema: unknown, field: string): FieldDef | undefined =>
  (objectSchema as { fields?: Record<string, FieldDef | undefined> } | null | undefined)?.fields?.[field];

const canUpdate = (ds: unknown): boolean => {
  const d = ds as Record<string, unknown> | null | undefined;
  return typeof d?.update === 'function' || typeof d?.updateOne === 'function' || typeof d?.patch === 'function';
};

export interface StageTarget {
  value: unknown;
  label: string;
  choices?: Array<{ value: unknown; label: string }>;
}

export interface StageChange {
  /** Whether this reader may press a stage of this record's path. */
  pressable: boolean;
  /**
   * An `'open'` page's unsaved draft is the only thing keeping the path a
   * readout (ADR-0170 D5): the path says the changes must be saved or cancelled
   * first.
   */
  held: boolean;
  /**
   * Whether the field's blocking `state_machine` admits a move from the
   * stored value to `value` — `true` for every value when no such rule
   * governs the field. Only meaningful while `pressable`.
   */
  admits: (value: unknown) => boolean;
  /** A write is in flight. */
  busy: boolean;
  /** The last refusal's lines, until the next press. */
  refusal: string[] | null;
  /**
   * Ask to move the record to `stage` (opens the confirmation). A stage that
   * stands for a slot with non-terminal alternatives (ADR-0160 D3) carries
   * `choices` (the slot's stages, parent first): the confirmation offers them
   * as a choice, the parent preselected.
   */
  request: (stage: StageTarget) => void;
  /** The confirmation dialog; render it once, beside the rails. */
  dialog: React.ReactNode;
}

export function useStageChange(allowStageChange: boolean, statusField: string | undefined): StageChange {
  const ctx = useRecordContext();
  const inline = useInlineEdit();
  const perms = usePermissions();
  const { t } = useDetailTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const { language } = useObjectTranslation();
  const [target, setTarget] = React.useState<StageTarget | null>(null);
  const [chosen, setChosen] = React.useState<unknown>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [refusal, setRefusal] = React.useState<string[] | null>(null);

  const objectName = ctx?.objectName;
  const recordId = ctx?.recordId;
  const dataSource = ctx?.dataSource;
  const fieldDef = statusField ? fieldDefOf(ctx?.objectSchema, statusField) : undefined;
  const pressable =
    allowStageChange
    && !!statusField
    && !!objectName
    && recordId != null && recordId !== ''
    && !!ctx?.data
    && canUpdate(dataSource)
    && !!inline?.canEdit
    // ADR-0170 D2/D5: a held draft (not the mere presence of inputs) turns the path into a readout.
    && !inline.holdsDraft
    && fieldDef?.readonly !== true
    && !isComputedDetailField(undefined, fieldDef)
    && !NON_EDITABLE_SYSTEM_FIELDS.has(statusField)
    && resolveFieldAffordance('recordEdit', perms, objectName, statusField);

  // ADR-0170 D5: on an open card a pending draft is why the path cannot be
  // pressed, and the reader is told so. A session keeps its silent readout.
  const held = allowStageChange && inline?.mode === 'open' && inline.holdsDraft && !!inline.canEdit;

  const storedRaw = statusField ? (ctx?.data as Record<string, unknown> | undefined)?.[statusField] : undefined;
  // A reference is stored as an id; an expanded one (`{ id, … }`) is read as its id.
  const stored = storedRaw !== null && typeof storedRaw === 'object' && 'id' in (storedRaw as object)
    ? (storedRaw as { id: unknown }).id
    : storedRaw;
  const reachable = statusField ? stateMachineNextValues(ctx?.objectSchema, statusField, stored) : null;
  const admits = (value: unknown): boolean => reachable === null || reachable.has(String(value));

  const request = React.useCallback((stage: StageTarget) => {
    setRefusal(null);
    setChosen(stage.value);
    setTarget(stage);
  }, []);

  const labelOf = (field: string): string => {
    const declared = fieldDefOf(ctx?.objectSchema, field)?.label;
    const fallback = declared == null ? field : String(pickLocalized(declared as Parameters<typeof pickLocalized>[0], language) ?? field);
    return objectName ? fieldLabel(objectName, field, fallback) : fallback;
  };

  const confirm = async () => {
    const picked = target?.choices?.find((c) => c.value === chosen);
    const stage = target && picked ? { ...target, value: picked.value, label: picked.label } : target;
    setTarget(null);
    if (!stage || !pressable || !admits(stage.value)) return;
    setBusy(true);
    const updatedAt = (ctx?.data as Record<string, unknown> | undefined)?.updated_at;
    const ifMatch = typeof updatedAt === 'string' ? updatedAt : undefined;
    try {
      await updateVia(dataSource, objectName!, recordId!, { [statusField!]: stage.value }, ifMatch ? { ifMatch } : undefined);
      await ctx?.refresh?.();
    } catch (err) {
      setRefusal(stageRefusalLines(err, statusField!, labelOf, t));
      // A stale token means the reader is looking at an old record: show the
      // current one, so a second press is judged against what is stored.
      if (isConcurrentUpdateError(err)) await ctx?.refresh?.();
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <AlertDialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('detail.pathStageChangeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('detail.pathStageChangeDescription', { stage: target?.label ?? '' })}
          </AlertDialogDescription>
          {target?.choices && target.choices.length > 1 && (
            <fieldset className="mt-2 space-y-1" data-stage-change-choices="">
              <legend className="sr-only">{t('detail.pathStageChoice')}</legend>
              {target.choices.map((c) => (
                <label key={String(c.value)} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="record-path-stage-choice"
                    checked={chosen === c.value}
                    onChange={() => setChosen(c.value)}
                  />
                  {c.label}
                </label>
              ))}
            </fieldset>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('detail.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => { void confirm(); }}>
            {t('detail.pathStageChangeConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { pressable, held, admits, busy, refusal, request, dialog };
}
