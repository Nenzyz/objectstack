// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Move to" of a list folder (ADR-0159 D11, FF-AC5): choose the new parent, or
 * the top level. The folder itself and everything beneath it are not offered
 * (a folder under its own subtree is a cycle the server refuses). Only folders
 * the reader can read are listed, as the tree shows them.
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Label } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { folderMayParent, subtreeIds, type ListFolder } from './listFolders.js';

export interface ListFolderMoveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: ListFolder;
  folders: readonly ListFolder[];
  /** Move. Resolves whether it was moved; `false` keeps the dialog open. */
  onSubmit: (parent: string | null) => Promise<boolean>;
}

export function ListFolderMoveDialog({ open, onOpenChange, folder, folders, onSubmit }: ListFolderMoveDialogProps) {
  const { t } = useObjectTranslation();
  const selectId = useId();
  const [parent, setParent] = useState(folder.parent ?? '');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  useEffect(() => {
    if (open) setParent(folder.parent ?? '');
  }, [open, folder.parent]);

  const options = useMemo(() => {
    const barred = subtreeIds(folders, folder.id);
    return folders.filter((f) => !barred.has(f.id) && (f.id === folder.parent || folderMayParent(f))).sort((a, b) => a.label.localeCompare(b.label));
  }, [folders, folder.id]);

  const submit = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (await onSubmit(parent === '' ? null : parent)) onOpenChange(false);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]" data-testid="list-folder-move-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('console.listFolders.move.title', { name: folder.label })}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-1 py-2">
          <Label htmlFor={selectId}>{t('console.listFolders.move.parent')}</Label>
          <select
            id={selectId}
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            data-testid="list-folder-move-parent"
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">{t('console.listFolders.move.topLevel')}</option>
            {options.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="list-folder-move-cancel">
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void submit()} data-testid="list-folder-move-submit">
            {t('console.listFolders.move.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
