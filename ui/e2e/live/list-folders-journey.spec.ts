import { test, expect } from '@playwright/test';
import { memberRequestContext, signInMember } from './member';

/**
 * ADR-0159 (FF1b) — the list folder journey, FF-AC1 → FF-AC5 → FF-AC3, on the
 * REAL stack: an administrator saves the Filter panel as a dynamic folder, the
 * tree shows it and lists exactly what the filter returns, and a grant to one
 * member makes it appear in that member's tree, read-only.
 *
 *   1. Alice applies `status = in_progress` to the task list and chooses
 *      "Save as folder" (FF-AC1). The tree opens on the new folder, `?folder=`
 *      names it, and the list shows the same 2 of 10 seeded tasks (FF-AC5).
 *   2. Before any grant the member's tree does not hold it (FF-AC2: private by
 *      default), asked through the list door.
 *   3. Alice opens Access rights, picks the member and grants `read` (FF-AC3).
 *      The member's tree now holds the folder with `read` access and no rename,
 *      re-filter or delete action; in the member's browser the folder opens and
 *      lists the same tasks.
 *   4. The folder is removed through the owner's delete door (cleanup).
 *
 * ENV-GATED: it needs the workspace backend serving the list-folder doors and
 * the showcase app. Set `LIVE_FOLDERS_E2E=1` to run it; without it the test is
 * skipped, so a pair that predates the folders is not failed by it.
 *
 * Run (with the live pair up, see playwright.live.config.ts):
 *   LIVE_FOLDERS_E2E=1 pnpm test:e2e:live e2e/live/list-folders-journey.spec.ts
 */
const APP = process.env.SHOWCASE_APP_NAME || 'showcase_app';
const API = process.env.LIVE_API_URL || 'http://localhost:3000';
const OBJECT = 'showcase_task';
const FILTER = encodeURIComponent(JSON.stringify({ logic: 'and', conditions: [{ field: 'status', operator: 'equals', value: 'in_progress' }] }));

type TreeFolder = { id: string; label: string; access: string; actions: string[] };

test.skip(!process.env.LIVE_FOLDERS_E2E, 'set LIVE_FOLDERS_E2E=1 with the live pair up to run the list folder journey');

test('a filter saved as a folder lists its records, stays private, and reaches a member by grant', async ({ page, request, browser }) => {
  const label = `E2E folder ${Date.now()}`;
  let folderId: string | undefined;

  const treeOf = async (api: typeof request): Promise<TreeFolder[]> => {
    const res = await api.get(`${API}/api/v1/list-folders?object=${OBJECT}`);
    expect(res.status(), 'the list door answers').toBe(200);
    return (await res.json()).data.folders as TreeFolder[];
  };

  try {
    await test.step('FF-AC1: Save as folder from the Filter panel', async () => {
      await page.goto(`/apps/${APP}/${OBJECT}?uf__filter=${FILTER}`);
      await expect(page.getByTestId('record-count-bar')).toContainText(/^2 /, { timeout: 30_000 });
      await page.getByTestId('toolbar-filter-trigger').click();
      await page.getByTestId('filter-save-as-folder').click();
      await page.getByTestId('personal-view-name-input').fill(label);
      await page.getByTestId('personal-view-name-submit').click();
    });

    await test.step('FF-AC5: the tree opens on the folder, ?folder= names it, the list is the filter\'s', async () => {
      await expect(page.getByTestId('list-folder-panel')).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(/[?&]folder=/);
      folderId = new URL(page.url()).searchParams.get('folder') ?? undefined;
      expect(folderId, 'the folder id in the address').toBeTruthy();
      await expect(page.getByTestId(`list-folder-node-${folderId}`)).toContainText(label);
      await expect(page.getByTestId(`list-folder-node-${folderId}`)).toHaveAttribute('aria-selected', 'true');
      // Without the quick filter in the address, the folder alone still lists the same 2 tasks.
      await page.goto(`/apps/${APP}/${OBJECT}?folder=${folderId}`);
      await expect(page.getByTestId('record-count-bar')).toContainText(/^2 /, { timeout: 30_000 });
    });

    const member = await signInMember(request, 'showcase_manager');
    const memberApi = await memberRequestContext(member);
    try {
      await test.step('FF-AC2: private by default, the member\'s tree does not hold it', async () => {
        expect((await treeOf(memberApi as never)).map((f) => f.id)).not.toContain(folderId);
      });

      await test.step('FF-AC3: Alice grants read to the member in the Access rights dialog', async () => {
        await page.getByTestId(`list-folder-menu-${folderId}`).click();
        await page.getByTestId('list-folder-action-share').click();
        const dialog = page.getByTestId('list-folder-access-dialog');
        await expect(dialog).toBeVisible();
        await dialog.getByTestId('list-folder-grant-type').selectOption('user');
        await dialog.getByTestId('list-folder-grant-principal').selectOption({ label: 'Live E2E showcase_manager' });
        await dialog.getByTestId('list-folder-grant-level').selectOption('read');
        await dialog.getByTestId('list-folder-grant-add').click();
        await expect(dialog.getByTestId('list-folder-grants')).toContainText('Live E2E showcase_manager');
      });

      await test.step('the member\'s tree holds it read-only, and their browser lists the same tasks', async () => {
        const mine = (await treeOf(memberApi as never)).find((f) => f.id === folderId);
        expect(mine, 'the granted folder is in the member\'s tree').toBeTruthy();
        expect(mine!.access).toBe('read');
        for (const action of ['rename', 'refilter', 'move', 'delete', 'share']) {
          expect(mine!.actions, `a read grant offers no ${action}`).not.toContain(action);
        }
        const context = await browser.newContext({
          storageState: member.storageState,
          baseURL: test.info().project.use.baseURL,
          viewport: { width: 1440, height: 900 },
        });
        try {
          const memberPage = await context.newPage();
          await memberPage.goto(`/apps/${APP}/${OBJECT}?folder=${folderId}`);
          await expect(memberPage.getByTestId('list-folder-panel')).toBeVisible({ timeout: 30_000 });
          await expect(memberPage.getByTestId(`list-folder-node-${folderId}`)).toContainText(label);
          await expect(memberPage.getByTestId('record-count-bar')).toContainText(/^2 /, { timeout: 30_000 });
        } finally {
          await context.close();
        }
      });
    } finally {
      await memberApi.dispose();
    }
  } finally {
    if (folderId) {
      const removed = await request.delete(`${API}/api/v1/list-folders/${encodeURIComponent(folderId)}`);
      expect(removed.ok(), `cleanup: the owner's delete door answered ${removed.status()}`).toBe(true);
    }
  }
});
