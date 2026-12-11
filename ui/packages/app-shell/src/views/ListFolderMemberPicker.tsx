// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Add to folder" (ADR-0159 D6, FF-AC9): choose the static folder the ticked
 * records go into. Only folders the server lists `members` for the reader on
 * are offered ({@link memberTargets}): never a dynamic folder, never a static
 * folder shared read-only. Choosing one adds at once.
 */

import { useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { Folder } from 'lucide-react';
import type { ListFolder } from './listFolders.js';

export interface ListFolderMemberPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: readonly ListFolder[];
  /** How many records are going in (shown in the title). */
  count: number;
  /** Add to `folder`. Resolves whether it was added; `false` keeps the dialog open. */
  onPick: (folder: ListFolder) => Promise<boolean>;
}

export function ListFolderMemberPicker({ open, onOpenChange, targets, count, onPick }: ListFolderMemberPickerProps) {
  const { t } = useObjectTranslation();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const pick = async (folder: ListFolder) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (await onPick(folder)) onOpenChange(false);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]" data-testid="list-folder-member-picker" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('console.listFolders.members.pickTitle', { total: count })}</DialogTitle>
        </DialogHeader>
        <ul className="m-0 grid max-h-72 list-none gap-0.5 overflow-y-auto p-0 py-2">
          {targets.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                disabled={busy}
                data-testid={`list-folder-member-target-${f.id}`}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50 max-sm:min-h-11"
                onClick={() => void pick(f)}
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{f.label}</span>
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="list-folder-member-cancel">
            {t('common.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
