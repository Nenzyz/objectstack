// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The folder tree panel beside a list (ADR-0159 D11, FF-AC5, FF-AC6).
 *
 * Draws "All", the Favourites group (the starred folders, flat), then the
 * reader's folders nested in label order; searches by label; hides itself
 * (the toolbar toggle brings it back); Add; and a context menu per folder.
 *
 * The panel decides nothing the server did not say. A menu action is drawn only
 * when the server listed it for the reader (`folder.actions`, FF-AC6); "New
 * folder here" and Add are drawn only when the host says the reader may create
 * folders. A folder whose stored condition the flat Filter builder cannot hold
 * shows a readable summary instead, and its "Edit filter" is disabled: it is
 * never flattened (ADR-0159 D8, Q3). The host performs every action.
 */

import { useMemo, useState } from 'react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { ChevronDown, ChevronRight, Folder, FolderCheck, FolderPlus, MoreHorizontal, PanelLeftClose, Star } from 'lucide-react';
import {
  buildFolderTree,
  conditionToBuilderGroup,
  describeCondition,
  favouriteFolders,
  folderMayDo,
  folderMayParent,
  searchFolderTree,
  type FolderTreeNode,
  type ListFolder,
} from './listFolders.js';

/** What a menu item asks the host to do. */
export type FolderMenuAction =
  | 'new'
  | 'newStatic'
  | 'rename'
  | 'refilter'
  | 'move'
  | 'copy'
  | 'delete'
  | 'share'
  | 'hide'
  | 'favourite';

export interface ListFolderPanelProps {
  folders: readonly ListFolder[];
  selectedId: string | undefined;
  /** `undefined` selects All. */
  onSelect: (id: string | undefined) => void;
  /** Close the panel (the toolbar toggle opens it again). */
  onHide: () => void;
  /** Whether the reader may create folders: Add and "New folder here" are drawn only then. */
  canCreate: boolean;
  onAdd: () => void;
  /** Create a static folder (hand-picked records); drawn with Add, when the reader may create folders. */
  onAddStatic?: () => void;
  onAction: (action: FolderMenuAction, folder: ListFolder) => void;
}

export function ListFolderPanel({ folders, selectedId, onSelect, onHide, canCreate, onAdd, onAddStatic, onAction }: ListFolderPanelProps) {
  const { t } = useObjectTranslation();
  const [term, setTerm] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const searching = term.trim() !== '';
  const tree = useMemo(() => searchFolderTree(buildFolderTree(folders), term), [folders, term]);
  const favourites = useMemo(
    () => favouriteFolders(folders).filter((f) => !searching || f.label.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())),
    [folders, term, searching],
  );

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const menuItems = (folder: ListFolder): Array<{ action: FolderMenuAction; label: string; disabled?: boolean }> => {
    const items: Array<{ action: FolderMenuAction; label: string; disabled?: boolean }> = [];
    if (canCreate && folderMayParent(folder)) items.push({ action: 'new', label: t('console.listFolders.menu.new') });
    if (canCreate && onAddStatic && folderMayParent(folder)) items.push({ action: 'newStatic', label: t('console.listFolders.menu.newStatic') });
    if (folderMayDo(folder, 'rename')) items.push({ action: 'rename', label: t('console.listFolders.menu.rename') });
    if (folderMayDo(folder, 'refilter') && folder.kind === 'dynamic' && !folder.declared) {
      items.push({ action: 'refilter', label: t('console.listFolders.menu.refilter'), disabled: conditionToBuilderGroup(folder.filter) === null });
    }
    if (folderMayDo(folder, 'move')) items.push({ action: 'move', label: t('console.listFolders.menu.move') });
    if (folderMayDo(folder, 'copy')) items.push({ action: 'copy', label: t('console.listFolders.menu.copy') });
    if (folderMayDo(folder, 'share')) items.push({ action: 'share', label: t('console.listFolders.menu.share') });
    if (folderMayDo(folder, 'hide')) items.push({ action: 'hide', label: t('console.listFolders.menu.hide') });
    items.push({ action: 'favourite', label: folder.favorite ? t('console.listFolders.menu.unstar') : t('console.listFolders.menu.star') });
    if (folderMayDo(folder, 'delete')) items.push({ action: 'delete', label: t('console.listFolders.menu.delete') });
    return items;
  };

  const renderNode = (node: FolderTreeNode, depth: number) => {
    const f = node.folder;
    const open = searching || !collapsed.has(f.id);
    const selected = f.id === selectedId;
    const readOnlyCondition = f.kind === 'dynamic' && f.filter !== undefined && conditionToBuilderGroup(f.filter) === null;
    return (
      <li key={f.id} role="none">
        <div
          role="treeitem"
          aria-selected={selected}
          aria-expanded={node.children.length > 0 ? open : undefined}
          data-testid={`list-folder-node-${f.id}`}
          data-depth={depth}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuFor(f.id);
          }}
          className={cn('group flex items-center gap-1 rounded-md pr-1 text-sm', selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          {node.children.length > 0 ? (
            <button
              type="button"
              className="flex h-6 w-5 shrink-0 items-center justify-center text-muted-foreground"
              data-testid={`list-folder-toggle-${f.id}`}
              aria-label={open ? t('console.listFolders.collapse') : t('console.listFolders.expand')}
              onClick={() => toggle(f.id)}
            >
              {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span className="w-5 shrink-0" aria-hidden="true" />
          )}
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left max-sm:min-h-11"
            data-testid={`list-folder-select-${f.id}`}
            title={readOnlyCondition ? describeCondition(f.filter) : f.label}
            onClick={() => onSelect(f.id)}
          >
            <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{f.label}</span>
            {f.favorite && <Star className="h-3 w-3 shrink-0 fill-current text-muted-foreground" aria-hidden="true" />}
          </button>
          <Popover open={menuFor === f.id} onOpenChange={(o) => setMenuFor(o ? f.id : null)}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 max-sm:h-11 max-sm:w-11"
                data-testid={`list-folder-menu-${f.id}`}
                aria-label={t('console.listFolders.menu.open', { name: f.label })}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-52 p-1" data-testid="list-folder-menu" role="menu">
              {menuItems(f).map((item) => (
                <button
                  key={item.action}
                  type="button"
                  role="menuitem"
                  aria-disabled={item.disabled ? true : undefined}
                  data-testid={`list-folder-action-${item.action}`}
                  className={cn(
                    'flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted max-sm:min-h-11',
                    item.disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
                    item.action === 'delete' && 'text-destructive',
                  )}
                  onClick={() => {
                    if (item.disabled) return;
                    setMenuFor(null);
                    onAction(item.action, f);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        {readOnlyCondition && (
          <p
            className="truncate pb-1 text-xs text-muted-foreground"
            style={{ paddingLeft: `${depth * 12 + 28}px` }}
            data-testid={`list-folder-readonly-${f.id}`}
            title={t('console.listFolders.readOnlyFilter')}
          >
            {describeCondition(f.filter)}
          </p>
        )}
        {node.children.length > 0 && open && (
          <ul role="group" className="m-0 list-none p-0">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <nav
      aria-label={t('console.listFolders.title')}
      data-testid="list-folder-panel"
      className="relative z-10 flex h-full w-60 shrink-0 flex-col border-r bg-background max-sm:absolute max-sm:inset-y-0 max-sm:left-0 max-sm:z-30 max-sm:w-72 max-sm:shadow-lg"
    >
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t('console.listFolders.title')}</h2>
        {canCreate && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            data-testid="list-folder-add"
            aria-label={t('console.listFolders.add')}
            title={t('console.listFolders.add')}
            onClick={onAdd}
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
        )}
        {canCreate && onAddStatic && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            data-testid="list-folder-add-static"
            aria-label={t('console.listFolders.addStatic')}
            title={t('console.listFolders.addStatic')}
            onClick={onAddStatic}
          >
            <FolderCheck className="h-4 w-4" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          data-testid="list-folder-hide"
          aria-label={t('console.listFolders.hide')}
          title={t('console.listFolders.hide')}
          onClick={onHide}
        >
          <PanelLeftClose className="h-4 w-4" />
        </Button>
      </div>
      <div className="px-2 py-1.5">
        <Input
          type="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t('console.listFolders.search')}
          aria-label={t('console.listFolders.search')}
          data-testid="list-folder-search"
          className="h-8"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <button
          type="button"
          data-testid="list-folder-all"
          aria-current={selectedId === undefined ? 'true' : undefined}
          className={cn(
            'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm max-sm:min-h-11',
            selectedId === undefined ? 'bg-accent text-accent-foreground' : 'hover:bg-muted',
          )}
          onClick={() => onSelect(undefined)}
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {t('console.listFolders.all')}
        </button>
        {favourites.length > 0 && (
          <section data-testid="list-folder-favourites" aria-label={t('console.listFolders.favourites')} className="mt-2">
            <h3 className="px-2 pb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {t('console.listFolders.favourites')}
            </h3>
            <ul className="m-0 list-none p-0">
              {favourites.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    data-testid={`list-folder-fav-select-${f.id}`}
                    aria-current={f.id === selectedId ? 'true' : undefined}
                    className={cn(
                      'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm max-sm:min-h-11',
                      f.id === selectedId ? 'bg-accent text-accent-foreground' : 'hover:bg-muted',
                    )}
                    onClick={() => onSelect(f.id)}
                  >
                    <Star className="h-3 w-3 shrink-0 fill-current text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{f.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ul role="tree" data-testid="list-folder-tree" aria-label={t('console.listFolders.title')} className="m-0 mt-2 list-none p-0">
          {tree.map((node) => renderNode(node, 0))}
          {searching && tree.length === 0 && (
            <li className="px-2 py-1 text-sm text-muted-foreground" data-testid="list-folder-no-match">
              {t('console.listFolders.noMatch')}
            </li>
          )}
        </ul>
      </div>
    </nav>
  );
}
