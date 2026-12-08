import { test, expect } from '@playwright/test';

/**
 * Live e2e for spec AC15 / AC17 (D8, D9): a customization draft of a member
 * package of an App is filed in the App's pair, and read back by item from the
 * member's own route.
 *
 * Needs a stack with a read-only MEMBER package, one that depends on an App and
 * ships a page. The default fork stack has none (the showcase is its own App),
 * so the spec runs only when the stack names one:
 *
 *   LIVE_MEMBER_PACKAGE=app.tcrm.orders LIVE_MEMBER_PAGE=tcrm_contract_record
 *   LIVE_APP_PAIR=app.objectstack.hotcrm.custom
 *
 * (AC16, the App's own route showing no pending change for the member's page,
 * is a UI leg and is not asserted here: the pair is shared by the App's members.)
 */
const API = process.env.LIVE_API_URL || 'http://localhost:3000';
const MEMBER = process.env.LIVE_MEMBER_PACKAGE;
const PAGE = process.env.LIVE_MEMBER_PAGE;
const APP_PAIR = process.env.LIVE_APP_PAIR;

test.skip(!MEMBER || !PAGE || !APP_PAIR, 'needs LIVE_MEMBER_PACKAGE, LIVE_MEMBER_PAGE and LIVE_APP_PAIR');

test('a member package\'s draft is filed in the App pair and read back from the member route (AC15, AC17)', async ({ request }) => {
  const headers = { 'Cache-Control': 'no-cache' };
  const ensured = await request.post(`${API}/api/v1/packages/${MEMBER}/ensure-customization`);
  expect(ensured.ok(), await ensured.text()).toBeTruthy();
  const pair = (await ensured.json()).data.packageId as string;
  // D9: the door names the App's pair, the same one Studio's banner and Changes dialog must name.
  expect(pair).toBe(APP_PAIR);

  const shipped = await request.get(`${API}/api/v1/meta/page/${PAGE}?package=${MEMBER}`, { headers });
  expect(shipped.ok(), await shipped.text()).toBeTruthy();
  const body = ((await shipped.json()).item ?? {}) as Record<string, unknown>;
  const { _packageId: _p, _provenance: _v, ...item } = body;

  try {
    const saved = await request.put(`${API}/api/v1/meta/page/${PAGE}?package=${pair}&mode=draft`, {
      data: { ...item, label: 'CD1 draft', overrides: { package: MEMBER } },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();

    // D8 / AC15: read back by item from the member's route.
    const read = await request.get(`${API}/api/v1/meta/page/${PAGE}?state=draft&package=${MEMBER}`, { headers });
    expect(read.status(), await read.text()).not.toBe(404);
    expect(((await read.json()).item ?? {}).label).toBe('CD1 draft');
  } finally {
    await request.delete(`${API}/api/v1/meta/page/${PAGE}?package=${pair}&state=draft`);
  }
});
