// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access-rights dialog of a list folder (ADR-0159 D1 / M2, FF-AC3 UI half).
 *
 * The grant table is the one door (`sys_list_folder_grant`): the dialog lists
 * every grant of the folder, adds one, changes its level and revokes it. The
 * server judges who may do each (the owner, or a `manage_list_folders` holder):
 * a refusal is shown in the dialog's own words, with the reader's input kept.
 *
 * - **add / change level**: the data API (`create`, `update` on the grant row);
 * - **revoke**: the grant door, `DELETE /api/v1/list-folders/:id/grants/:grantId`
 *   (the member baseline carries no delete bit), never the data API's delete;
 * - **principal picker**: the sharing rules' recipient vocabulary
 *   (`./listFolderPrincipals.ts`), a native select per kind so it is one control
 *   on every device. A principal already granted at that kind is not offered
 *   twice, and a new kind clears the choice (an id of one kind is not another's).
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { Trash2 } from 'lucide-react';
import { LIST_FOLDER_GRANT_OBJECT, type ListFolder } from './listFolders.js';
import {
  FOLDER_PRINCIPAL_TYPES,
  loadPrincipalCandidates,
  type FolderPrincipalType,
  type PrincipalCandidate,
} from './listFolderPrincipals.js';

type Level = 'read' | 'edit';

interface Grant {
  id: string;
  principal_type: FolderPrincipalType;
  principal: string;
  access: Level;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function readGrants(rows: unknown, folderId: string): Grant[] {
  if (!Array.isArray(rows)) return [];
  const out: Grant[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string') continue;
    const folder = isRecord(row.folder) ? row.folder.id : row.folder;
    if (folder !== folderId) continue;
    if (!FOLDER_PRINCIPAL_TYPES.includes(row.principal_type as FolderPrincipalType) || typeof row.principal !== 'string') continue;
    out.push({
      id: row.id,
      principal_type: row.principal_type as FolderPrincipalType,
      principal: row.principal,
      access: row.access === 'edit' ? 'edit' : 'read',
    });
  }
  return out;
}

export interface ListFolderAccessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: ListFolder;
  dataSource: DataSource;
  /** Revoke through the grant door. */
  deleteGrant: (folderId: string, grantId: string) => Promise<void>;
  /** The catalog reader for the `position` kind (the console's metadata store). */
  ensureMetadataType?: (type: string) => Promise<unknown>;
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

export function ListFolderAccessDialog({ open, onOpenChange, folder, dataSource, deleteGrant, ensureMetadataType }: ListFolderAccessDialogProps) {
  const { t } = useObjectTranslation();
  const typeId = useId();
  const principalId = useId();
  const levelId = useId();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [candidates, setCandidates] = useState<Partial<Record<FolderPrincipalType, PrincipalCandidate[]>>>({});
  const [type, setType] = useState<FolderPrincipalType>('user');
  const [principal, setPrincipal] = useState('');
  const [level, setLevel] = useState<Level>('read');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The folder's grants, read through the data API by folder.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setGrants(null);
    Promise.resolve(dataSource.find(LIST_FOLDER_GRANT_OBJECT, { $filter: { folder: folder.id }, $top: 500 }))
      .then((res: unknown) => {
        if (!cancelled) setGrants(readGrants(isRecord(res) ? res.data : undefined, folder.id));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setGrants([]);
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [open, dataSource, folder.id]);

  // Candidates of every kind the dialog names: the chosen kind and the kinds of the grants it lists.
  const neededTypes = useMemo(() => {
    const kinds = new Set<FolderPrincipalType>([type]);
    for (const g of grants ?? []) kinds.add(g.principal_type);
    return [...kinds];
  }, [type, grants]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    for (const kind of neededTypes) {
      if (candidates[kind]) continue;
      loadPrincipalCandidates(kind, { dataSource, ensureMetadataType }).then((list) => {
        if (!cancelled) setCandidates((prev) => (prev[kind] ? prev : { ...prev, [kind]: list }));
      });
    }
    return () => {
      cancelled = true;
    };
    // `candidates` is read only to skip a kind already loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, neededTypes, dataSource, ensureMetadataType]);

  const nameOf = useCallback(
    (g: Grant) => candidates[g.principal_type]?.find((c) => c.value === g.principal)?.label ?? g.principal,
    [candidates],
  );
  const typeLabel = (kind: FolderPrincipalType): string => ({
    user: t('console.listFolders.access.types.user'),
    team: t('console.listFolders.access.types.team'),
    business_unit: t('console.listFolders.access.types.business_unit'),
    unit_and_subordinates: t('console.listFolders.access.types.unit_and_subordinates'),
    position: t('console.listFolders.access.types.position'),
  })[kind];
  const levelLabel = (l: Level) => (l === 'edit' ? t('console.listFolders.access.levels.edit') : t('console.listFolders.access.levels.read'));

  const offered = useMemo(() => {
    const taken = new Set((grants ?? []).filter((g) => g.principal_type === type).map((g) => g.principal));
    return (candidates[type] ?? []).filter((c) => !taken.has(c.value));
  }, [candidates, grants, type]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      const row = { folder: folder.id, principal_type: type, principal, access: level };
      const created = (await dataSource.create(LIST_FOLDER_GRANT_OBJECT, row)) as { id?: unknown } | undefined;
      const id = typeof created?.id === 'string' ? created.id : undefined;
      if (id) setGrants((prev) => [...(prev ?? []), { id, principal_type: type, principal, access: level }]);
      else {
        // The create answered no id: read the grants back rather than leave the row missing until reopening.
        const res: unknown = await dataSource.find(LIST_FOLDER_GRANT_OBJECT, { $filter: { folder: folder.id }, $top: 500 });
        setGrants(readGrants(isRecord(res) ? res.data : undefined, folder.id));
      }
      setPrincipal('');
    });
  const changeLevel = (grant: Grant, next: Level) =>
    run(async () => {
      await dataSource.update(LIST_FOLDER_GRANT_OBJECT, grant.id, { access: next });
      setGrants((prev) => (prev ?? []).map((g) => (g.id === grant.id ? { ...g, access: next } : g)));
    });
  const revoke = (grant: Grant) =>
    run(async () => {
      await deleteGrant(folder.id, grant.id);
      setGrants((prev) => (prev ?? []).filter((g) => g.id !== grant.id));
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]" data-testid="list-folder-access-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('console.listFolders.access.title', { name: folder.label })}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-3 py-1">
          <ul className="grid gap-1.5" data-testid="list-folder-grants" aria-label={t('console.listFolders.access.grants')}>
            {grants && grants.length === 0 && (
              <li className="text-sm text-muted-foreground" data-testid="list-folder-grants-empty">
                {t('console.listFolders.access.none')}
              </li>
            )}
            {(grants ?? []).map((g) => (
              <li key={g.id} data-testid={`list-folder-grant-row-${g.id}`} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-muted-foreground">{typeLabel(g.principal_type)}: </span>
                  {nameOf(g)}
                </span>
                <select
                  className={`${selectClass} w-28 shrink-0`}
                  data-testid={`list-folder-grant-level-${g.id}`}
                  aria-label={t('console.listFolders.access.level')}
                  value={g.access}
                  disabled={busy}
                  onChange={(e) => void changeLevel(g, e.target.value as Level)}
                >
                  <option value="read">{levelLabel('read')}</option>
                  <option value="edit">{levelLabel('edit')}</option>
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  data-testid={`list-folder-grant-revoke-${g.id}`}
                  aria-label={t('console.listFolders.access.revoke')}
                  title={t('console.listFolders.access.revoke')}
                  onClick={() => void revoke(g)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>

          <div className="grid gap-2 border-t pt-3" data-testid="list-folder-grant-form">
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor={typeId}>{t('console.listFolders.access.type')}</Label>
                <select
                  id={typeId}
                  className={selectClass}
                  data-testid="list-folder-grant-type"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value as FolderPrincipalType);
                    setPrincipal('');
                  }}
                >
                  {FOLDER_PRINCIPAL_TYPES.map((kind) => (
                    <option key={kind} value={kind}>{typeLabel(kind)}</option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor={levelId}>{t('console.listFolders.access.level')}</Label>
                <select
                  id={levelId}
                  className={selectClass}
                  data-testid="list-folder-grant-level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as Level)}
                >
                  <option value="read">{levelLabel('read')}</option>
                  <option value="edit">{levelLabel('edit')}</option>
                </select>
              </div>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={principalId}>{t('console.listFolders.access.principal')}</Label>
              <select
                id={principalId}
                className={selectClass}
                data-testid="list-folder-grant-principal"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value)}
              >
                <option value="">{t('console.listFolders.access.choose')}</option>
                {offered.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive" data-testid="list-folder-access-error">
                {error}
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="list-folder-access-close">
            {t('common.close')}
          </Button>
          <Button type="button" disabled={!principal || busy} onClick={() => void add()} data-testid="list-folder-grant-add">
            {t('console.listFolders.access.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
