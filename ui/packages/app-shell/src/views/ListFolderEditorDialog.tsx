// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The folder editor (ADR-0159 D11, FF-AC6): the name and the conditions of a
 * dynamic folder, drawn with the same Filter builder the list's Filter panel
 * uses.
 *
 * - **new**: a name and the conditions (seeded from the list's own Filter
 *   panel, so "New folder here" starts from what the reader is looking at);
 * - **refilter**: the conditions of an existing folder, without the name.
 *
 * The dialog writes nothing. It hands the trimmed name and the builder's group
 * to `onSubmit` and waits; it closes only when that resolves `true`, so a
 * refusal keeps the reader's input. A folder with no finished condition is not
 * a folder (ADR-0159 D4), so Save is off until one row is complete.
 */

import { useEffect, useId, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DIALOG_VIEWPORT_GUTTER,
  FilterBuilder,
  Input,
  Label,
} from '@object-ui/components';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { builderGroupToCondition } from './listFolders.js';

export interface ListFolderEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'new' | 'refilter';
  title: string;
  initialName?: string;
  initialGroup: FilterBuilderRowGroup | undefined;
  /** The builder's field choices for the folder's object. */
  fields: Array<{ value: string; label: string; type?: string; options?: Array<{ value: string; label: string }>; referenceTo?: string; displayField?: string }>;
  /** Save. Resolves whether it was saved; `false` keeps the dialog open. */
  onSubmit: (name: string, group: FilterBuilderRowGroup) => Promise<boolean>;
}

const EMPTY_GROUP: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] } as FilterBuilderRowGroup;

export function ListFolderEditorDialog({ open, onOpenChange, mode, title, initialName = '', initialGroup, fields, onSubmit }: ListFolderEditorDialogProps) {
  const { t } = useObjectTranslation();
  const nameId = useId();
  const [name, setName] = useState(initialName);
  const [group, setGroup] = useState<FilterBuilderRowGroup>(initialGroup ?? EMPTY_GROUP);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Each opening starts from what it was opened with.
  useEffect(() => {
    if (open) {
      setName(initialName);
      setGroup(initialGroup ?? EMPTY_GROUP);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seeded on opening only
  }, [open]);

  const trimmed = name.trim();
  const lowered = builderGroupToCondition(group);
  const ready = lowered.ok && (mode === 'refilter' || trimmed !== '');
  const submit = async () => {
    if (!ready || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (await onSubmit(trimmed, group)) onOpenChange(false);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`sm:max-w-[640px] ${DIALOG_VIEWPORT_GUTTER}`} data-testid="list-folder-editor-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-2">
          {mode === 'new' && (
            <div className="grid gap-1">
              <Label htmlFor={nameId}>{t('console.listFolders.name')}</Label>
              <Input
                id={nameId}
                autoFocus
                value={name}
                maxLength={255}
                onChange={(e) => setName(e.target.value)}
                data-testid="list-folder-editor-name"
              />
            </div>
          )}
          <div className="grid gap-1">
            <Label>{t('console.listFolders.conditions')}</Label>
            <FilterBuilder allowGroups fields={fields} value={group} onChange={setGroup} />
            {!lowered.ok && (
              <p className="text-xs text-muted-foreground" data-testid="list-folder-editor-hint">
                {lowered.reason === 'nested_group' ? t('console.objectView.filterNestedNotSavable') : t('console.listFolders.needsCondition')}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="list-folder-editor-cancel">
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={!ready || submitting} onClick={() => void submit()} data-testid="list-folder-editor-submit">
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
