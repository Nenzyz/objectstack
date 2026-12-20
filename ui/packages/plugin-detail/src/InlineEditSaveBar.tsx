/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * InlineEditSaveBar — the record-level sticky Save/Cancel bar for inline edit
 * (objectui#2407 P1). Reads the shared `InlineEditContext` (draft / editing /
 * saving / error) and commits the WHOLE draft in ONE atomic write, so
 * cross-field validation runs against a consistent record instead of the old
 * per-field save-on-blur loop.
 *
 * Two persistence modes:
 *   - **DataSource mode** (record page): one `dataSource.update(obj, id, draft,
 *     { ifMatch: data.updated_at })` → `refresh()`. A `409 CONCURRENT_UPDATE`
 *     opens `<ConcurrentUpdateDialog>` (reload / overwrite), reusing the OCC UX
 *     that previously lived in `record:details`.
 *   - **Callback mode** (standalone drawer): loops a caller-supplied
 *     `onFieldSave(field, value)` over the draft, preserving the drawer's
 *     existing per-field persistence contract with plugin-gantt/calendar/kanban.
 *
 * While the session is active the bar also owns the record-level keyboard
 * shortcuts (objectui#2572): **Esc** cancels (when no popover/dialog is open)
 * and **Cmd/Ctrl+Enter** saves — both respecting `saving`/`locked`.
 *
 * The bar renders nothing unless the record is actively being edited.
 *
 * ## Validation authority on this surface: the SERVER (objectui#6868)
 *
 * ⚖️ Ruled by the maintainer on 2026-08-31 (decision batch #13, on
 * https://github.com/objectstack-ai/objectui/issues/6868). Recorded here
 * because, until that ruling, the inline-edit surface's lack of client-side
 * validation was an ABSENCE, and an absence and a decision look identical in
 * code. This comment is the difference.
 *
 * The ruling, in its own words:
 *
 *   1. 正式记录:行内编辑面的校验权威是**服务端**…此前这是一个「缺席」,现在是
 *      一个「决定」——在相应模块注释写明并指向本裁定。
 *   2. 交付物:把服务端 `VALIDATION_FAILED` 拒绝**映射为就地字段提示**(拒绝信息
 *      已含字段与规则,缺的只是呈现层)——用户不再看到原始服务器错误。
 *   3. ⛔ 不抽取共享求值器。
 *   4. ⛔ 照旧不写第二套校验实现——服务端是唯一规则源,前端只做呈现。
 *
 * What that means for anyone editing this module:
 *
 *   - ⛔ Do NOT add a client-side rule evaluator here, and do NOT call
 *     `buildValidationRules` from this surface. The form surface's producer
 *     emits a react-hook-form rule DESCRIPTOR, not a verdict; RHF is the only
 *     evaluator in the repo, and this package depends on neither. Wiring one
 *     up would create a second rule source that can disagree with the server —
 *     which is precisely how AI-authored metadata gets a green form and a
 *     rejected write.
 *   - ✅ DO present what the server already decided. The refusal envelope is
 *     field-scoped: `@objectstack/objectql`'s validators throw
 *     `VALIDATION_FAILED` with `fields[]`, and `@object-ui/react`'s
 *     `extractFieldErrors` is the ONE in-repo normaliser for it (the same one
 *     `form.tsx` uses). This module reads that normaliser and renders per-field
 *     reasons; it never re-derives a rule.
 *
 * The rule kinds the engine refuses on this surface were measured on a real
 * ObjectQL engine before the ruling: `required` (empty AND null), `minLength`,
 * `maxLength`, `email`, `url`, `min`, `max` — every one a `VALIDATION_FAILED`
 * with the prior value left in storage. So no invalid value reachable here
 * survives the write; the only defect was the SHAPE of the refusal the user saw.
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { Check, X, Loader2 } from 'lucide-react';
import {
  useInlineEdit,
  extractFieldErrors,
  extractWriteErrorMessage,
  isExternalWriteRefusal,
  sameInlineValue,
  useInlineEditHeaderState,
  usePublishInlineEditFace,
  type InlineEditRefusalLine,
  type WriteFieldError,
} from '@object-ui/react';
import { useDetailTranslation } from './useDetailTranslation';
import {
  ConcurrentUpdateDialog,
  isConcurrentUpdateError,
  type ConcurrentUpdateConflict,
} from './ConcurrentUpdateDialog';

export interface InlineEditSaveBarProps {
  /** DataSource for the atomic-update path (record page). */
  dataSource?: any;
  /** Object machine name for the atomic-update path. */
  objectName?: string;
  /** Record id for the atomic-update path. */
  recordId?: string | number | null;
  /** Current server record — supplies `updated_at` for the OCC `ifMatch` token. */
  data?: any;
  /** Re-fetch the record after a successful save / reload. */
  refresh?: () => void | Promise<void>;
  /** Map a field machine name to a user-facing label (for the conflict dialog). */
  fieldLabelFor?: (name: string) => string | undefined;
  /**
   * Callback-persistence mode (drawer): when provided, the save loops this
   * per-field callback over the draft instead of issuing a DataSource update.
   * Takes precedence over the DataSource path.
   */
  onFieldSave?: (field: string, value: any) => void | Promise<void>;
  /** When true, disables Save and shows a lock hint (e.g. approval-locked). */
  locked?: boolean;
  /** Tooltip/label explaining why the record is locked. */
  lockedHint?: string;
  className?: string;
  /**
   * CREATE mode (ADR-0158 D4): the session is a new record, not an edit. Save is
   * ONE insert of `values` (the base record: defaults and prefill) with the
   * staged draft over it; `onCreated` receives the saved record. Cancel and Esc
   * call `onCancel` and write nothing. The server's refusal is presented as in an
   * edit. Takes precedence over the DataSource update path.
   */
  create?: {
    values: Record<string, any>;
    /**
     * Client check before the insert: field name → reason, or `null` when the
     * draft may go. The reasons are shown beside the fields and nothing is sent
     * (CD-AC16 e). The server stays the backstop: its refusal is presented as in
     * an edit.
     */
    validate?: (values: Record<string, any>) => Record<string, string> | null;
    submit: (values: Record<string, any>) => Promise<any>;
    onCreated: (record: any) => void;
    onCancel: () => void;
  };
}

/**
 * The shape `isConcurrentUpdateError` narrows to, DERIVED from the predicate
 * rather than restated here (objectui#6477).
 *
 * `buildConflict` below is that predicate's ONLY in-repo consumer, and it used
 * to take `err: any` — which discarded the narrowing one line after the call
 * site drew it, so the predicate's return type reached no typed consumer at
 * all. objectui#6421 / PR #6474 had just made that return type honest
 * (`code?: 'CONCURRENT_UPDATE'`, optional because the `name` limb carries no
 * `code`); this alias is what makes something listen.
 *
 * Derived, not copied, on purpose: a restated literal shape is a second
 * declaration that drifts silently, and the two disagreeing is exactly the
 * failure this card was opened to rule out. Written this way the compiler
 * re-checks every read in `buildConflict` against whatever the predicate
 * currently promises, so a future narrowing that stops covering
 * `currentRecord` / `currentVersion` is a red build here rather than a fresh
 * `any`.
 */
type NarrowedBy<F> = F extends (arg: unknown) => arg is infer N ? N : never;
type ConcurrentUpdateErrorShape = NarrowedBy<typeof isConcurrentUpdateError>;

/**
 * Signature of the module-local `buildConflict` callback. Exported as a TYPE
 * only, for its pin test to reach — the callback itself stays inside the
 * component. Deliberately NOT re-exported from `src/index.tsx`, which lists
 * every published name explicitly, so the package surface is unchanged.
 */
export type BuildConflict = (
  draft: Record<string, any>,
  err: ConcurrentUpdateErrorShape,
) => ConcurrentUpdateConflict;

/**
 * Strip noisy backend prefixes so the inline error reads cleanly.
 *
 * The LAST-RESORT channel since objectui#6868: it is what the user sees only
 * when the refusal is not field-scoped (a transport failure, a permission
 * denial, a bare `Error`). A `VALIDATION_FAILED` never reaches it — that path
 * goes through {@link attributeInlineRefusal} and renders per field.
 */
function cleanError(err: any): string {
  const raw = err?.message || err?.error || String(err ?? 'Save failed');
  return String(raw)
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^[A-Z][A-Z0-9_]+:\s*/, '');
}

/**
 * Attribute a rejected inline save to the FIELDS it is about, or answer `null`
 * when it is not field-scoped (objectui#6868 deliverable 2).
 *
 * Two sources, in strict order, and neither of them guesses:
 *
 *  1. **The envelope.** `extractFieldErrors` — `@object-ui/react`'s single
 *     in-repo normaliser, the same one `form.tsx` reads — accepts the three
 *     shapes a `VALIDATION_FAILED` can arrive in (`validationErrors` from
 *     `@object-ui/data-objectstack`'s re-wrap, `details.fields` from the raw
 *     `@objectstack/client` error, or a bare `fields`) and drops any entry with
 *     no usable `field`. That drop is the point: a wrong mark on an innocent
 *     input is worse than the undirected string it replaces. This is the ONLY
 *     source for the DataSource path, whose write is one atomic multi-key
 *     update — nothing else there can say which key the server refused.
 *
 *  2. **The call shape, in callback mode only.** The drawer's persistence
 *     contract loops `onFieldSave(field, value)` one field at a time, so a
 *     rejection from that call belongs to that field by CONSTRUCTION, not by
 *     inference — the write in flight carried exactly one key. `inFlightField`
 *     is passed only from that loop; the atomic path passes `undefined`, so a
 *     multi-key write can never be attributed this way.
 *
 * ⚠️ This function evaluates NOTHING. It reads the server's verdict and says
 * which input it belongs beside. Adding a rule check here would be the second
 * validation implementation the ruling forbids.
 *
 * Module-local on purpose: its pin drives it through the rendered bar, which is
 * how the mapping is actually reached, so exporting it would widen the module's
 * name surface (and its fast-refresh footprint) for nothing.
 */
function attributeInlineRefusal(
  err: unknown,
  inFlightField?: string,
): WriteFieldError[] | null {
  const fromEnvelope = extractFieldErrors(err);
  if (fromEnvelope) return fromEnvelope;
  if (!inFlightField) return null;
  // Field-scoped by the call shape, but the envelope carried no per-field text
  // — fall back to the envelope's top-level reason rather than marking an input
  // with no reason next to it (the rule `form.tsx` applies to the same case).
  const message = extractWriteErrorMessage(err) || cleanError(err);
  return [{ field: inFlightField, message }];
}

/**
 * The `field` the server names on an OBJECT-LEVEL refusal (objectui#13292).
 *
 * `@objectstack/objectql`'s rule validator attributes a rule to its first
 * declared field and, when the rule declares none (a `script` rule, or a rule
 * whose `fields` is empty), to this sentinel instead — the documented contract
 * ("`_record` for an object-level rule"). It names no input, so it is never a
 * label and never a per-field hint.
 */
const RECORD_LEVEL_FIELD = '_record';

/**
 * A refusal split by what each entry is ABOUT (objectui#13292): `fieldLevel`
 * entries name a field of the record and are presented as today — labelled in
 * the banner and published as a per-field hint; `recordLevel` messages name no
 * field, so they are shown alone, the way `form.tsx` falls back to the
 * envelope's own text when an entry names no field it renders.
 */
interface SplitRefusal {
  fieldLevel: WriteFieldError[];
  recordLevel: string[];
}

/**
 * Sort attributed entries into field-level and record-level.
 *
 * `extractFieldErrors` is shared and keeps any entry with a non-empty `field`,
 * so the `_record` sentinel (and a `field` naming nothing on the object) passes
 * through it; deciding what such an entry is belongs HERE, on the surface that
 * presents it — not in the shared normaliser.
 */
function splitRefusal(
  entries: WriteFieldError[],
  isRecordField: (name: string) => boolean,
): SplitRefusal {
  const fieldLevel: WriteFieldError[] = [];
  const recordLevel: string[] = [];
  for (const entry of entries) {
    if (entry.field !== RECORD_LEVEL_FIELD && isRecordField(entry.field)) {
      fieldLevel.push(entry);
    } else if (entry.message) {
      recordLevel.push(entry.message);
    }
  }
  return { fieldLevel, recordLevel };
}

/**
 * Issue a partial-record update through whichever method the DataSource
 * exposes. Mirrors the update/updateOne/patch fallback + `ifMatch` OCC token
 * that `record:details` used for its per-field save.
 *
 * Exported for the package's other in-place writer, `record:path`'s stage
 * press, so the record page has one update path; not re-exported from
 * `src/index.tsx`.
 */
export async function updateVia(
  ds: any,
  objectName: string,
  recordId: string | number,
  patch: Record<string, any>,
  opts?: { ifMatch?: string },
): Promise<void> {
  if (typeof ds?.update === 'function') {
    await ds.update(objectName, recordId, patch, opts);
  } else if (typeof ds?.updateOne === 'function') {
    await ds.updateOne(objectName, recordId, patch, opts);
  } else if (typeof ds?.patch === 'function') {
    await ds.patch(objectName, recordId, patch, opts);
  } else {
    throw new Error(
      '[InlineEditSaveBar] DataSource exposes no update/updateOne/patch method; cannot persist inline edit',
    );
  }
}

/**
 * The save logic of the record page's inline-edit session (ADR-0170 D3): the
 * empty-draft path, the pre-save checks, the atomic `ifMatch` write of the
 * changed keys, the 409 dialog, the server's `VALIDATION_FAILED` presented per
 * field, the record-level refusal lines and the keyboard. It is lifted out of
 * {@link InlineEditSaveBar} so every face of the session (the sticky bar here,
 * the `page:header` Save and Cancel) shares ONE save and one `saving` state; a
 * face changes where the buttons are drawn, never what a save does.
 *
 * Which faces apply follows the page's `recordEdit` mode: a `'session'` page has
 * the sticky bar only, an `'open'` page puts Save and Cancel in the header while
 * a change is pending and keeps the sticky bar as the fallback.
 *
 * `options.keyboard` (default `true`) installs the Cmd/Ctrl+Enter, Enter and Esc
 * listener; a host that mounts two faces sets it on one of them so a key never
 * saves twice.
 */
export function useInlineEditSave(
  {
    dataSource,
    objectName,
    recordId,
    data,
    refresh,
    fieldLabelFor,
    onFieldSave,
    locked = false,
    lockedHint,
    create,
  }: InlineEditSaveBarProps,
  options: { keyboard?: boolean } = {},
) {
  const keyboard = options.keyboard !== false;
  const { t } = useDetailTranslation();
  // One insert per create: `saving` is state, so two clicks in one tick would
  // both see it false. The ref is the synchronous half of the same guard.
  const insertingRef = React.useRef(false);
  const inline = useInlineEdit();
  const [conflict, setConflict] = React.useState<ConcurrentUpdateConflict | null>(null);
  const [conflictBusy, setConflictBusy] = React.useState(false);
  /** User-facing name for a rejected field; the machine name when the host resolves none. */
  const labelForField = React.useCallback(
    (name: string) => fieldLabelFor?.(name) || name,
    [fieldLabelFor],
  );

  const canAtomic = !!dataSource && !!objectName && recordId != null;

  /**
   * Record-level lines of the last refusal, held beside the banner text they
   * were rendered into (objectui#13292). Shown only while the session's
   * `error` is still that same text, so the context's own clears (`enter()`,
   * teardown, the next save) retire them without a second reset path.
   */
  const [recordRefusal, setRecordRefusal] = React.useState<{
    error: string;
    messages: string[];
  } | null>(null);

  /**
   * Whether `name` is a field of the record this bar is editing — the only
   * names that may carry a label and a per-field hint (objectui#13292). This
   * surface holds no object schema, so it accepts what it can see: a key the
   * user staged, a key of the server record, or a name the host resolves to a
   * label of its own (a host that echoes the machine name back resolves
   * nothing).
   */
  const isRecordField = React.useCallback(
    (name: string) => {
      if (inline && Object.prototype.hasOwnProperty.call(inline.draft, name)) return true;
      if (data && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)) {
        return true;
      }
      const label = fieldLabelFor?.(name);
      return !!label && label !== name;
    },
    [inline, data, fieldLabelFor],
  );

  /**
   * Present a rejected save. A field-scoped refusal is published to the shared
   * session as a per-field map, which the field renderers (`DetailSection`,
   * `HeaderHighlight`) draw beside the input the server named — the in-place
   * hint objectui#6868 asks for. The record-level `error` is set either way, so
   * the bar keeps a summary for a field that is collapsed or scrolled out of
   * view, the same reason `form.tsx` keeps its banner.
   *
   * Publishing through the context rather than local state is also what makes
   * the attribution unable to outlive its session: `enter()` and teardown clear
   * both slots, so a stale hint cannot reappear over a later edit.
   */
  const presentRefusal = React.useCallback(
    (err: unknown, inFlightField?: string) => {
      if (!inline) return;
      // A write the object's external datasource does not admit (ADR-0015,
      // `EXTERNAL_WRITE_FORBIDDEN`) is about the whole object, not a field:
      // it reads the read-only line and marks no input.
      if (isExternalWriteRefusal(err)) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(t('form.readOnlyExternalSource'));
        return;
      }
      const attributed = attributeInlineRefusal(err, inFlightField);
      if (!attributed) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(cleanError(err));
        return;
      }
      const labelOf = (name: string) => fieldLabelFor?.(name) || name;
      const { fieldLevel, recordLevel } = splitRefusal(attributed, isRecordField);
      // objectui#13292: an object-level rule's refusal names no field, so its
      // message reads alone — no label prefix, and no per-field hint.
      const lines = [
        ...fieldLevel.map((r) => `${labelOf(r.field)}: ${r.message}`),
        ...recordLevel,
      ];
      const error = lines.length > 0 ? lines.join('; ') : cleanError(err);
      setRecordRefusal(recordLevel.length > 0 ? { error, messages: recordLevel } : null);
      inline.setFieldErrors(
        fieldLevel.length > 0 ? Object.fromEntries(fieldLevel.map((r) => [r.field, r.message])) : null,
      );
      inline.setError(error);
    },
    [inline, fieldLabelFor, isRecordField, t],
  );

  /**
   * Build the conflict payload for `<ConcurrentUpdateDialog>` from a 409. A
   * single-field draft shows the classic per-field before/after; a multi-field
   * draft names the record and lists each field with its label and both values
   * (`fields`, objectstack#33346), never the two maps as raw JSON.
   */
  const buildConflict = React.useCallback<BuildConflict>(
    (draft, err) => {
      const keys = Object.keys(draft);
      // No `as` cast here: the narrowed type already declares `currentRecord`
      // as `Record<string, unknown> | null`, which is exactly what the conflict
      // payload takes. That cast was the only type this value ever got.
      const current = err?.currentRecord ?? null;
      if (keys.length === 1) {
        const f = keys[0];
        return {
          field: f,
          label: fieldLabelFor?.(f),
          pendingValue: draft[f],
          currentValue: current ? current[f] : undefined,
          currentVersion: err?.currentVersion,
          currentRecord: current,
        };
      }
      const currentSubset = current
        ? Object.fromEntries(keys.map((k) => [k, current[k]]))
        : undefined;
      return {
        field: keys.join(', '),
        label: t('detail.concurrentUpdateRecordLabel', { defaultValue: 'this record' }),
        pendingValue: draft,
        currentValue: currentSubset,
        currentVersion: err?.currentVersion,
        currentRecord: current,
        fields: keys.map((k) => ({
          field: k,
          label: fieldLabelFor?.(k),
          pendingValue: draft[k],
          currentValue: current ? current[k] : undefined,
        })),
      };
    },
    [fieldLabelFor, t],
  );

  const handleSave = React.useCallback(async () => {
    if (!inline) return;
    if (create) {
      if (insertingRef.current) return;
      const values = { ...create.values, ...inline.draft };
      const invalid = create.validate?.(values);
      if (invalid) {
        inline.setFieldErrors(invalid);
        inline.setError(Object.entries(invalid).map(([f, m]) => `${labelForField(f)}: ${m}`).join('; '));
        return;
      }
      insertingRef.current = true;
      inline.setSaving(true);
      inline.setError(null);
      inline.setFieldErrors(null);
      try {
        const saved = await create.submit(values);
        create.onCreated(saved);
      } catch (err) {
        presentRefusal(err);
        inline.setSaving(false);
      } finally {
        insertingRef.current = false;
      }
      return;
    }
    // ADR-0170 D2: the write carries the CHANGED keys only. The provider already
    // drops a key typed back to the saved value; this also holds against a saved
    // record that moved under the draft, so an unchanged value is never written
    // (and never creates an accidental translation, ADR-0169 D4).
    const draft = changedKeysOf(inline.draft, data);
    const entries = Object.entries(draft);
    // No edits staged → just leave edit mode (matches the old empty-save path).
    if (entries.length === 0) {
      inline.reset();
      return;
    }
    // ADR-0168 D8: the checks the body registered (`requiredWhen`, on the page's
    // entry or the object's field) run BEFORE the write. A refusal is published
    // per field, beside its input, exactly where a server refusal lands; nothing
    // is written. This is a courtesy, not a rule evaluator of the bar's own: the
    // body decides, and the server still judges what the object declares.
    const refused = inline.validate?.(draft);
    if (refused) {
      inline.setError(null);
      inline.setFieldErrors(refused);
      return;
    }
    inline.setSaving(true);
    inline.setError(null);
    inline.setFieldErrors(null);
    // Callback mode persists ONE key per call, so the key in flight is what a
    // rejection is about. Stays `undefined` on the atomic path, where the write
    // carries every edited key at once and only the envelope can attribute it.
    let inFlightField: string | undefined;
    try {
      if (onFieldSave) {
        // Callback mode (drawer): persist each edited field sequentially so a
        // single backend rejection short-circuits, preserving the caller's
        // per-field contract.
        for (const [field, value] of entries) {
          inFlightField = field;
          await onFieldSave(field, value);
        }
        inFlightField = undefined;
      } else if (canAtomic) {
        // DataSource mode (record page): ONE atomic write of only the edited
        // keys, OCC-guarded by the record's current updated_at.
        const ifMatch =
          typeof data?.updated_at === 'string' ? (data.updated_at as string) : undefined;
        await updateVia(dataSource, objectName!, recordId!, draft, ifMatch ? { ifMatch } : undefined);
        await refresh?.();
      }
      inline.reset();
    } catch (err) {
      if (isConcurrentUpdateError(err) && canAtomic) {
        // Stay in edit mode; the dialog drives reload / overwrite.
        setConflict(buildConflict(draft, err));
      } else {
        // objectui#6868: the server is the validation authority here, so a
        // refusal is PRESENTED, never re-derived.
        presentRefusal(err, inFlightField);
      }
    } finally {
      inline.setSaving(false);
    }
  }, [inline, create, onFieldSave, canAtomic, data, dataSource, objectName, recordId, refresh, buildConflict, presentRefusal, labelForField]);

  const closeConflict = React.useCallback(() => {
    setConflict(null);
    setConflictBusy(false);
  }, []);

  const handleConflictReload = React.useCallback(async () => {
    setConflictBusy(true);
    try {
      await refresh?.();
    } finally {
      // Discard the pending draft — the user chose the server's version.
      inline?.reset();
      closeConflict();
    }
  }, [refresh, inline, closeConflict]);

  const handleConflictOverwrite = React.useCallback(async () => {
    if (!conflict || !canAtomic) {
      closeConflict();
      return;
    }
    setConflictBusy(true);
    try {
      // Re-key the write against the version the server reported in the 409 —
      // "I've seen the newer record, apply my whole draft on top of it."
      const draft = changedKeysOf(inline?.draft ?? {}, data);
      const opts = conflict.currentVersion ? { ifMatch: conflict.currentVersion } : undefined;
      await updateVia(dataSource, objectName!, recordId!, draft, opts);
      await refresh?.();
      inline?.reset();
    } catch (err) {
      // Same presentation contract as the first save — an overwrite the server
      // refuses on validation grounds gets per-field reasons, not a raw string.
      presentRefusal(err);
    } finally {
      closeConflict();
    }
  }, [conflict, canAtomic, inline, data, dataSource, objectName, recordId, refresh, closeConflict, presentRefusal]);

  // Record-level keyboard shortcuts for the shared edit session
  // (objectui#2572 item 5): Cmd/Ctrl+Enter commits the draft, Esc cancels.
  // Installed only while a draft is held. Esc defers to any open Radix layer
  // (popover / select / dropdown / dialog) — those own Escape for "close the
  // layer", so the session only cancels when nothing is stacked on top.
  // Both respect the in-flight `saving` state; save also respects `locked`
  // and stands down while the conflict dialog drives the session.
  //
  // ADR-0170 D2/D9: the listener lives while a change is PENDING (`holdsDraft`),
  // not while inputs are drawn — an open card with no change has nothing to
  // save or cancel. In an `'open'` page Esc reverts only the focused field; it
  // never discards the whole card (Cancel does that).
  const holdsDraft = !!inline?.holdsDraft;
  // A create is never "revert the field": its Esc cancels the whole insert.
  const openMode = inline?.mode === 'open' && !create;
  const saving = !!inline?.saving;
  const cancelSession = inline?.cancel;
  const revertField = inline?.revertField;
  const cancel = React.useCallback(() => {
    cancelSession?.();
    create?.onCancel();
  }, [cancelSession, create]);
  const conflictOpen = !!conflict;
  const canEditNow = !!inline?.canEdit || !!create;
  const saveBlocked = locked || !canEditNow;
  React.useEffect(() => {
    if (!holdsDraft || !keyboard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        if (saving || saveBlocked || conflictOpen) return;
        e.preventDefault();
        void handleSave();
        return;
      }
      if (e.key === 'Enter' && openMode) {
        // ADR-0170 D9: Enter saves from a single-line input of the card, and only
        // from there. Never mid-composition (the IME's Enter confirms a candidate),
        // never while a floating layer is open, never inside a picker or a
        // multi-line / choice control, whose Enter keeps its own meaning.
        if (e.defaultPrevented || e.shiftKey || e.altKey) return;
        if (e.isComposing || (e as { keyCode?: number }).keyCode === 229) return;
        if (saving || saveBlocked || conflictOpen) return;
        if (isFloatingLayerOpen()) return;
        if (!isSingleLineCardInput(e.target)) return;
        e.preventDefault();
        void handleSave();
        return;
      }
      if (e.key === 'Escape') {
        if (e.defaultPrevented || saving || conflictOpen) return;
        // An open floating layer (lookup/select popover, dropdown, dialog)
        // owns this Esc — let it close instead of tearing down the draft.
        if (isFloatingLayerOpen()) return;
        if (openMode) {
          // Q2: revert the focused field only.
          const host = (document.activeElement as HTMLElement | null)?.closest?.('[data-inline-input]');
          const field = host?.getAttribute('data-inline-input');
          if (field && revertField) {
            e.preventDefault();
            revertField(field);
          }
          return;
        }
        e.preventDefault();
        cancel?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [holdsDraft, keyboard, openMode, saving, saveBlocked, conflictOpen, handleSave, cancel, revertField]);

  const recordMessages =
    inline && recordRefusal && recordRefusal.error === inline.error ? recordRefusal.messages : [];

  /** The last refusal as lines: one per field, then the record-level sentences. */
  const refusal = React.useMemo<InlineEditRefusalLine[]>(() => {
    if (!inline?.error) return [];
    const lines: InlineEditRefusalLine[] = [];
    for (const [field, message] of Object.entries(inline.fieldErrors ?? {})) {
      lines.push({ field, label: labelForField(field), message });
    }
    for (const message of recordMessages) lines.push({ message });
    return lines.length > 0 ? lines : [{ message: inline.error }];
    // `recordMessages` is rebuilt per render from a stable pair; its text is the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline?.error, inline?.fieldErrors, recordMessages.join('\u0000'), labelForField]);

  return {
    inline,
    /** A change is pending: the face draws Save and Cancel. */
    holdsDraft,
    /** Run the save (create insert, atomic update, or per-field callbacks). */
    save: handleSave,
    /** Discard the draft (and, in a create, leave through the host's `onCancel`). */
    cancel,
    saving,
    /** Save cannot run now: the record is locked or no longer editable. Cancel still works. */
    saveBlocked,
    /** Why Save is disabled, when it is: the host's lock hint, else the generic reason. */
    saveBlockedReason: saveBlocked ? (lockedHint ?? (locked ? undefined : t('detail.saveBlockedNotEditable'))) : undefined,
    /** Record-level refusal lines the server attributed to no drawn field. */
    recordMessages,
    /** The last refusal as lines (field reasons, then record-level sentences). */
    refusal,
    labelForField,
    /** The 409 dialog; a face renders it once. */
    conflictDialog: (
      <ConcurrentUpdateDialog
        open={!!conflict}
        conflict={conflict}
        busy={conflictBusy}
        onCancel={closeConflict}
        onReload={handleConflictReload}
        onOverwrite={handleConflictOverwrite}
      />
    ),
  };
}

/** An open floating layer (popover, menu, dialog) owns Enter and Esc for itself. */
function isFloatingLayerOpen(): boolean {
  return !!document.querySelector(
    '[data-radix-popper-content-wrapper], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  );
}

/** Input types whose Enter means "done with this line" rather than anything of their own. */
const SINGLE_LINE_INPUT_TYPES = new Set(['', 'text', 'number', 'email', 'tel', 'url', 'search']);

/**
 * Whether `target` is a single-line text-like input drawn by the card itself
 * (ADR-0170 D9): not a textarea, a select, a combobox trigger or the search box
 * of a picker, whose Enter selects an option or commits a typed date.
 */
function isSingleLineCardInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLInputElement)) return false;
  if (!SINGLE_LINE_INPUT_TYPES.has(target.type)) return false;
  if (!target.closest('[data-inline-input]')) return false;
  if (target.closest('[data-inline-picker], [role="combobox"], [role="listbox"], [cmdk-root]')) return false;
  if (target.getAttribute('role') === 'combobox' || target.getAttribute('aria-haspopup')) return false;
  return true;
}

/** The draft keys whose value differs from the saved record's (ADR-0170 D2). */
function changedKeysOf(
  draft: Record<string, any>,
  saved: Record<string, any> | null | undefined,
): Record<string, any> {
  if (!saved || typeof saved !== 'object') return draft;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(draft)) {
    if (!sameInlineValue(value, saved[key])) out[key] = value;
  }
  return out;
}

/**
 * The sticky bottom bar: the fallback face of the session's Save and Cancel
 * (ADR-0170 D3), drawn while a change is pending (`holdsDraft`) on a page that
 * has no `page:header` row to carry them, and the one face of a `'session'` page.
 */
export const InlineEditSaveBar: React.FC<InlineEditSaveBarProps> = (props) => {
  const { className } = props;
  const { t } = useDetailTranslation();
  const { inline, holdsDraft, save, cancel, saving, saveBlocked, saveBlockedReason, recordMessages, refusal, labelForField, conflictDialog } =
    useInlineEditSave(props);

  // ADR-0170 D3: on an `'open'` page the `page:header` row carries Save and
  // Cancel while a change is pending. The bar publishes the session's face for
  // that row and stands down — except where the header cannot be reached: no
  // `page:header` on the page, or its Save scrolled out of view (Q3).
  usePublishInlineEditFace(
    inline && holdsDraft && inline.mode === 'open'
      ? { saving, saveBlocked, saveBlockedReason, error: inline.error, refusal }
      : null,
    { save, cancel },
  );
  const header = useInlineEditHeaderState();
  const headerFace = !!inline && inline.mode === 'open' && header.mounted;
  const drawBar = !headerFace || !header.saveVisible;

  // Render nothing unless a provider is present and a change is pending.
  if (!inline || !holdsDraft) return null;
  if (!drawBar) return <>{conflictDialog}</>;

  return (
    <>
      <div
        className={cn(
          'sticky bottom-0 z-30 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-md border bg-background/95 px-3 py-2 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/80',
          className,
        )}
        role="region"
        aria-label={t('detail.editFieldsInline')}
        // objectui#12248: this bar sticks to the bottom edge with Save at its
        // right end, which is where a host's floating launcher sits (the
        // console assistant's button covered Save at 1440 wide). The marker
        // asks such chrome to step aside while the two overlap; the console's
        // `ConsoleChatbotFab` reads it. A DOM attribute, not a prop.
        data-fab-yield=""
        data-inline-edit-face="sticky"
      >
        {/* objectui#6868: a field-scoped refusal reads as one reason PER FIELD,
            named by the field's own label, instead of the raw server string.
            The SAME reasons are drawn beside each input by the field renderers
            (they read `fieldErrors` off this session); this summary stays
            because a rejected field can be collapsed or scrolled out of view —
            the reason `form.tsx` keeps its banner too. */}
        {inline.error && (
          <div
            role="alert"
            className="mr-auto max-w-md rounded-md border border-destructive/20 bg-destructive/10 px-2 py-1 text-xs text-destructive"
          >
            {inline.fieldErrors || recordMessages.length > 0 ? (
              <ul className="space-y-0.5">
                {Object.entries(inline.fieldErrors ?? {}).map(([field, message]) => (
                  <li key={field} data-inline-field-error={field}>
                    <span className="font-medium">{labelForField(field)}</span>
                    {': '}
                    {message}
                  </li>
                ))}
                {/* objectui#13292: record-level reasons name no field — the
                    rule's own sentence, with no label in front of it. */}
                {recordMessages.map((message, i) => (
                  <li key={`record-${i}`} data-inline-record-error="">
                    {message}
                  </li>
                ))}
              </ul>
            ) : (
              inline.error
            )}
          </div>
        )}
        {/* The lock REASON is surfaced by DetailView's approval-lock band; here
            we only disable Save so a locked record can't be written. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={cancel}
          disabled={inline.saving}
          className="h-11 gap-2 sm:h-9"
        >
          <X className="h-4 w-4" />
          <span>{t('detail.cancel')}</span>
        </Button>
        <Button
          variant="default"
          size="sm"
          onClick={save}
          disabled={inline.saving || saveBlocked}
          className="h-11 gap-2 sm:h-9"
          title={saveBlockedReason}
        >
          {inline.saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          <span>{inline.saving ? t('detail.saving') : t('detail.save')}</span>
        </Button>
      </div>
      {conflictDialog}
    </>
  );
};

export default InlineEditSaveBar;
