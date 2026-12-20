/**
 * RecordCreateView — a record page in CREATE mode (ADR-0158 D4).
 *
 * A record page that declares `serves: ['create']` is the page its object's New
 * opens. This view draws that page over a DRAFT record instead of a saved one:
 *
 *  - the draft's base is the object's declared defaults with the caller's
 *    prefill over them (a related list's parent link, a calendar day, a query
 *    string); what the user types is staged in the same record-level inline-edit
 *    session the saved record's edit uses, which starts already editing;
 *  - blocks that read or write by the record id are left out of the drawn page
 *    (`pruneRecordPageForCreate`), so nothing here asks for an id that does not
 *    exist: the view mounts no data load of its own, and what the page's
 *    remaining blocks fetch they fetch without one;
 *  - Save is ONE insert through the data source (the API's own door, so hooks,
 *    defaults, sequences and permissions run on the server), then the host is
 *    told (`onCreated`); the route replaces the URL with `/record/:id`, where
 *    the same page now opens on the saved record. Cancel and Esc call
 *    `onCancel` and write nothing;
 *  - the server is the validation authority (the inline-edit ruling): a refusal
 *    is presented beside the field it names, never re-derived here.
 *
 * It is a sibling of `RecordDetailView`, not a mode of it: that view is keyed
 * on a saved record in every effect it runs, and a create has none.
 */
import { useMemo } from 'react';
import { useInlineEdit } from '@object-ui/react';
import { Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import {
  HighlightFieldsProvider,
  InlineEditProvider,
  RecordContextProvider,
  SchemaRenderer,
  toastRecordSave,
} from '@object-ui/react';
import { InlineEditSaveBar } from '@object-ui/plugin-detail';
import { schemaDefaultValues } from '@object-ui/plugin-form/core';
import { recordSaveMessage, useLocalization, useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { servedObjectLabel } from '../hooks/servedObjectLabel.js';
import { withPageTabsUrlSync } from '../utils/pageTabsUrlSync.js';
import { pruneRecordPageForCreate } from './recordPageCreateMode.js';
import { drawnFieldNames, requiredFieldErrors } from './recordCreateValidation.js';
import { useRegisterUnsavedEdits } from '../chrome/unsavedEdits.js';

export interface RecordCreateViewProps {
  dataSource: any;
  objectName: string;
  /** The record page that serves create, as `usePageAssignment` resolved it. */
  page: unknown;
  /** The object's definition from the metadata registry. */
  objectDef: any;
  /** Values the draft opens with over the declared defaults (parent link, seed, query string). */
  prefill?: Record<string, unknown>;
  /** The record was inserted. The host replaces the URL (route) or resolves its action (hosted). */
  onCreated: (record: any) => void;
  /** Cancel or Esc. The host decides where to go; nothing was written. */
  onCancel: () => void;
}

/**
 * The unsaved-edits leave guard (CD-FORK3 review F2): the form page New used to
 * open has one, so a half-filled draft is not lost silently to a link click, a
 * shell menu or a reload. Dirty is "something is staged"; Cancel and a
 * successful Save clear the session first (the click is the confirmation).
 */
function CreateLeaveGuard({ message }: { message: string }) {
  const inline = useInlineEdit();
  useRegisterUnsavedEdits(!!inline && Object.keys(inline.draft).length > 0, message);
  return null;
}

/**
 * The prefill (a query string, an AI chat draft, a related list's parent link)
 * reduced to fields the user may write: declared on the object, and not
 * `readonly`, `hidden` or computed. A key the page does not draw is kept, since a
 * parent link need not be on the page; the server stays the authority.
 */
function writableOnly(objectDef: any, prefill: Record<string, unknown> | undefined): Record<string, unknown> {
  const fields = (objectDef?.fields ?? {}) as Record<string, any>;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(prefill ?? {})) {
    const f = fields[name];
    if (!f || f.readonly || f.readOnly || f.hidden || f.expression || ['formula', 'summary', 'autonumber'].includes(f.type)) continue;
    out[name] = value;
  }
  return out;
}

export function RecordCreateView({ dataSource, objectName, page, objectDef, prefill, onCreated, onCancel }: RecordCreateViewProps) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const { currency: homeCurrency } = useLocalization();
  const perms = usePermissions();

  // The draft's base: declared defaults, the prefill over them. Runtime
  // defaults (`NOW()`, CEL) are the server's to resolve at insert, as in the form.
  const values = useMemo(
    () => ({ ...schemaDefaultValues(objectDef, { currentUserId: perms.userId, homeCurrency }), ...writableOnly(objectDef, prefill) }),
    [objectDef, perms.userId, homeCurrency, prefill],
  );
  const drawnPage = useMemo(() => withPageTabsUrlSync(pruneRecordPageForCreate(page), {}) as any, [page]);
  const label = objectDef ? servedObjectLabel(objectDef, language, objectLabel) : objectName;

  if (perms.isLoaded && !perms.can(objectName, 'create')) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="create-refused">
        <Empty>
          <Lock className="mx-auto mb-3 h-6 w-6 text-muted-foreground" />
          <EmptyTitle>{label}</EmptyTitle>
          <EmptyDescription>{t('form.noPermissionToSave')}</EmptyDescription>
        </Empty>
      </div>
    );
  }

  // Client check before Save (CD-AC16 e, ADR-0158 D4.3): only a required field the
  // page draws and the user can fill; the server's refusal is the backstop.
  const drawn = useMemo(() => drawnFieldNames(page, objectDef), [page, objectDef]);
  const validate = (draft: Record<string, unknown>) =>
    requiredFieldErrors({
      objectDef,
      draft,
      drawn,
      message: (field) => t('validation.required', { field, defaultValue: '{{field}} is required' }),
    });
  const submit = async (draft: Record<string, unknown>) => dataSource.create(objectName, draft);
  const created = (saved: any) => {
    toastRecordSave(toast, recordSaveMessage(t, { label, objectDef, saved, mode: 'create' }));
    onCreated(saved);
  };

  return (
    <div className="h-full bg-background overflow-hidden flex flex-col relative" data-record-page-root="" data-record-create="">
      <RecordContextProvider
        objectName={objectName}
        recordId={undefined}
        data={values}
        objectSchema={objectDef}
        dataSource={dataSource}
        headerSystemActions={[]}
      >
        {/* ADR-0170 D3/D9: a page that opts into the open card gets its header Save and
            Cancel and its input faces on create too; the create session itself is unchanged. */}
        <InlineEditProvider creating canEdit mode={(page as { recordEdit?: unknown } | null | undefined)?.recordEdit === 'open' ? 'open' : 'session'}>
          <HighlightFieldsProvider>
            <CreateLeaveGuard message={t('form.unsavedChanges')} />
            <div className="flex-1 overflow-auto p-3 sm:p-4 lg:p-6 scroll-pb-48">
              <SchemaRenderer schema={drawnPage} />
              <InlineEditSaveBar
                dataSource={dataSource}
                objectName={objectName}
                fieldLabelFor={(name: string) => objectDef?.fields?.[name]?.label}
                create={{ values, validate, submit, onCreated: created, onCancel }}
              />
            </div>
          </HighlightFieldsProvider>
        </InlineEditProvider>
      </RecordContextProvider>
    </div>
  );
}
