// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Add to folder" for one or many records (ADR-0159 D6, FF-AC9): the one place
 * the list's selection bar and the record page both put records into a static
 * folder. It tells the reader what happened (added / already there) or the
 * server's refusal in its own words; a refused add is never counted as done.
 */

import { useCallback } from 'react';
import { toast } from 'sonner';
import { useObjectTranslation } from '@object-ui/i18n';
import type { ListFolder, ListFoldersApi } from './listFolders.js';

/** Ids of the records that have one (a row without an id cannot be a member). */
export function recordIdsOf(records: readonly any[]): string[] {
  return records.map((r) => r?.id).filter((id): id is string => typeof id === 'string' && id !== '');
}

export function useAddRecordsToFolder(listFolders: Pick<ListFoldersApi, 'addMembers'>, source: string) {
  const { t } = useObjectTranslation();
  const addMembers = listFolders.addMembers;
  /** Resolves whether the records were added (`false`: nothing to add, or refused). */
  return useCallback(
    async (folder: ListFolder, recordIds: readonly string[]): Promise<boolean> => {
      if (recordIds.length === 0) return false;
      try {
        const { added, already } = await addMembers(folder.id, recordIds);
        toast.success(t('console.listFolders.members.added', { total: added, name: folder.label }), {
          ...(already > 0 ? { description: t('console.listFolders.members.alreadyIn', { total: already }) } : {}),
        });
        return true;
      } catch (err) {
        console.error(`[${source}] A list folder write failed:`, err);
        toast.error(t('console.listFolders.failed'), {
          description: err instanceof Error ? err.message : String(err),
          classNames: { description: 'whitespace-pre-line' },
        });
        return false;
      }
    },
    [addMembers, source, t],
  );
}
