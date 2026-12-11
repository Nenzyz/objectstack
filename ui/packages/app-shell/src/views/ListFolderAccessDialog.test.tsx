// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0159 D1 / M2 (FF1b) — the access-rights dialog of a list folder.
 *
 * WHAT IS PINNED.
 *  - The dialog lists the folder's grants as the grant table holds them
 *    (`sys_list_folder_grant`, read by folder), each with the principal's name
 *    and its level, and says who owns the folder.
 *  - The principal picker is the recipient vocabulary of the sharing rules
 *    (`RECIPIENT_RECORD_KINDS` and `RECIPIENT_REGISTRY_KINDS`): user, team,
 *    business unit, unit and subordinates read their directory object; a
 *    position is a catalog item stored by name. Picking another kind clears
 *    the principal.
 *  - Add writes one grant through the data API (folder, type, principal,
 *    level); a level change is an update of that row; Revoke is the grant door
 *    `DELETE /api/v1/list-folders/:id/grants/:grantId`, never the data API's
 *    delete.
 *  - A principal that is already granted is not offered twice; a refused write
 *    keeps the dialog's input and says why.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { ListFolderAccessDialog } from './ListFolderAccessDialog.js';
import { loadPrincipalCandidates } from './listFolderPrincipals.js';

afterEach(() => cleanup());

const FOLDER = {
  id: 'f1', label: 'Paris leads', parent: null, kind: 'dynamic', declared: false, access: 'owner',
  actions: ['rename', 'share'], favorite: false, owner_id: 'u1',
} as never;

const DIRECTORY: Record<string, any[]> = {
  sys_user: [{ id: 'u2', name: 'Bob' }, { id: 'u3', name: 'Carol' }],
  sys_team: [{ id: 't1', name: 'Sales team' }],
  sys_business_unit: [{ id: 'b1', name: 'EMEA' }, { id: 'b0', name: 'Root' }],
};

function mount({ grants = [] as any[], deleteGrant = vi.fn(async () => {}), createFails = false, createNoId = false } = {}) {
  const rows = grants.map((g) => ({ ...g }));
  const dataSource = {
    find: vi.fn(async (resource: string, _params?: unknown) => {
      if (resource === 'sys_list_folder_grant') return { data: rows };
      return { data: DIRECTORY[resource] ?? [] };
    }),
    create: vi.fn(async (_r: string, data: any) => {
      if (createFails) throw new Error('Only the owner may share this folder.');
      const row = { id: 'g_new', ...data };
      rows.push(row);
      return createNoId ? {} : row;
    }),
    update: vi.fn(async (_r: string, id: string, patch: any) => {
      Object.assign(rows.find((r) => r.id === id) ?? {}, patch);
      return {};
    }),
    delete: vi.fn(async () => ({})),
  };
  const ensureType = vi.fn(async (type: string) => (type === 'position' ? [{ name: 'sales_manager', label: 'Sales manager' }] : []));
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <ListFolderAccessDialog
        open
        onOpenChange={() => {}}
        folder={FOLDER}
        dataSource={dataSource as never}
        deleteGrant={deleteGrant}
        ensureMetadataType={ensureType}
      />
    </I18nProvider>,
  );
  return { dataSource, deleteGrant, ensureType };
}

const GRANT = { id: 'g1', folder: 'f1', principal_type: 'user', principal: 'u2', access: 'read' };

describe('ListFolderAccessDialog', () => {
  it('lists the folder\'s grants, read by folder, each named by its principal', async () => {
    const { dataSource } = mount({ grants: [GRANT, { id: 'g2', folder: 'f1', principal_type: 'team', principal: 't1', access: 'edit' }] });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    await waitFor(() => expect(within(dialog).getByTestId('list-folder-grant-row-g1')).toHaveTextContent('Bob'));
    await waitFor(() => expect(within(dialog).getByTestId('list-folder-grant-row-g2')).toHaveTextContent('Sales team'));
    expect((within(dialog).getByTestId('list-folder-grant-level-g2') as HTMLSelectElement).value).toBe('edit');
    const read = dataSource.find.mock.calls.find(([r]) => r === 'sys_list_folder_grant')!;
    expect(read[1]).toMatchObject({ $filter: { folder: 'f1' } });
  });

  it('adds a grant: picks a kind, then a principal of that kind, then a level', async () => {
    const { dataSource } = mount();
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-type'), { target: { value: 'unit_and_subordinates' } });
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'EMEA' })).toBeInTheDocument());
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-principal'), { target: { value: 'b0' } });
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-level'), { target: { value: 'edit' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-grant-add'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder_grant', {
      folder: 'f1', principal_type: 'unit_and_subordinates', principal: 'b0', access: 'edit',
    }));
    await waitFor(() => expect(within(dialog).getByTestId('list-folder-grant-row-g_new')).toHaveTextContent('Root'));
  });

  it('reads the grants back when the create answers no id (N9)', async () => {
    const { dataSource } = mount({ createNoId: true });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-type'), { target: { value: 'team' } });
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Sales team' })).toBeInTheDocument());
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-principal'), { target: { value: 't1' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-grant-add'));
    await waitFor(() => expect(within(dialog).getByTestId('list-folder-grant-row-g_new')).toHaveTextContent('Sales team'));
    expect(dataSource.find.mock.calls.filter(([r]) => r === 'sys_list_folder_grant')).toHaveLength(2);
  });

  it('cannot add before a principal is chosen, and a new kind clears the choice', async () => {
    mount();
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    expect(within(dialog).getByTestId('list-folder-grant-add')).toBeDisabled();
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Carol' })).toBeInTheDocument());
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-principal'), { target: { value: 'u3' } });
    expect(within(dialog).getByTestId('list-folder-grant-add')).not.toBeDisabled();
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-type'), { target: { value: 'team' } });
    expect((within(dialog).getByTestId('list-folder-grant-principal') as HTMLSelectElement).value).toBe('');
    expect(within(dialog).getByTestId('list-folder-grant-add')).toBeDisabled();
  });

  it('does not offer a principal that already holds a grant of that kind', async () => {
    mount({ grants: [GRANT] });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Carol' })).toBeInTheDocument());
    expect(within(dialog).queryByRole('option', { name: 'Bob' })).toBeNull();
  });

  it('a position is picked from the catalog and stored by its name', async () => {
    const { dataSource, ensureType } = mount();
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-type'), { target: { value: 'position' } });
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Sales manager' })).toBeInTheDocument());
    expect(ensureType).toHaveBeenCalledWith('position');
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-principal'), { target: { value: 'sales_manager' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-grant-add'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith('sys_list_folder_grant', {
      folder: 'f1', principal_type: 'position', principal: 'sales_manager', access: 'read',
    }));
  });

  it('changing a level updates that row through the data API', async () => {
    const { dataSource } = mount({ grants: [GRANT] });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    await within(dialog).findByTestId('list-folder-grant-row-g1');
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-level-g1'), { target: { value: 'edit' } });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_list_folder_grant', 'g1', { access: 'edit' }));
  });

  it('Revoke goes through the grant door, never the data API\'s delete, and the row goes', async () => {
    const { dataSource, deleteGrant } = mount({ grants: [GRANT] });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    await within(dialog).findByTestId('list-folder-grant-row-g1');
    fireEvent.click(within(dialog).getByTestId('list-folder-grant-revoke-g1'));
    await waitFor(() => expect(deleteGrant).toHaveBeenCalledWith('f1', 'g1'));
    await waitFor(() => expect(within(dialog).queryByTestId('list-folder-grant-row-g1')).toBeNull());
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('a refused add says why and keeps the picker as it was', async () => {
    mount({ createFails: true });
    const dialog = await screen.findByTestId('list-folder-access-dialog');
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Carol' })).toBeInTheDocument());
    fireEvent.change(within(dialog).getByTestId('list-folder-grant-principal'), { target: { value: 'u3' } });
    fireEvent.click(within(dialog).getByTestId('list-folder-grant-add'));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Only the owner may share this folder.'));
    expect((within(dialog).getByTestId('list-folder-grant-principal') as HTMLSelectElement).value).toBe('u3');
  });
});

describe('loadPrincipalCandidates', () => {
  it('reads a record kind from its directory object and a position from the catalog', async () => {
    const find = vi.fn(async (resource: string) => ({ data: DIRECTORY[resource] ?? [] }));
    const ensureType = vi.fn(async () => [{ name: 'b', label: 'Beta' }, { name: 'a', label: 'Alpha' }, { nolabel: true }]);
    expect(await loadPrincipalCandidates('user', { dataSource: { find } as never })).toEqual([
      { value: 'u2', label: 'Bob' }, { value: 'u3', label: 'Carol' },
    ]);
    expect(find.mock.calls[0][0]).toBe('sys_user');
    expect(await loadPrincipalCandidates('business_unit', { dataSource: { find } as never })).toHaveLength(2);
    expect(find.mock.calls[1][0]).toBe('sys_business_unit');
    expect(await loadPrincipalCandidates('position', { dataSource: { find } as never, ensureMetadataType: ensureType })).toEqual([
      { value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' },
    ]);
  });

  it('answers nothing, not an error, when a kind\'s source is unreadable', async () => {
    const find = vi.fn(async () => { throw new Error('403'); });
    expect(await loadPrincipalCandidates('team', { dataSource: { find } as never })).toEqual([]);
    expect(await loadPrincipalCandidates('position', { dataSource: { find } as never })).toEqual([]);
  });
});
