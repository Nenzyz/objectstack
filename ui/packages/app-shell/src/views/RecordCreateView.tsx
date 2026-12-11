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

export function RecordCreateView({ dataSource, objectName, page, objectDef, prefill, onCreated, onCancel }: RecordCreateViewProps) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const { currency: homeCurrency } = useLocalization();
  const perms = usePermissions();

  // The draft's base: declared defaults, the prefill over them. Runtime
  // defaults (`NOW()`, CEL) are the server's to resolve at insert, as in the form.
  const values = useMemo(
    () => ({ ...schemaDefaultValues(objectDef, { currentUserId: perms.userId, homeCurrency }), ...prefill }),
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
        <InlineEditProvider creating canEdit>
          <HighlightFieldsProvider>
            <div className="flex-1 overflow-auto p-3 sm:p-4 lg:p-6 scroll-pb-48">
              <SchemaRenderer schema={drawnPage} />
              <InlineEditSaveBar
                dataSource={dataSource}
                objectName={objectName}
                fieldLabelFor={(name: string) => objectDef?.fields?.[name]?.label}
                create={{ values, submit, onCreated: created, onCancel }}
              />
            </div>
          </HighlightFieldsProvider>
        </InlineEditProvider>
      </RecordContextProvider>
    </div>
  );
}
