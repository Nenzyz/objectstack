// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 D6 — the `profile-rail` template places an `aside`, and the page
 * carries `asideDefaultOpen`. The aside is a slot like any other: a second
 * `aside` is refused; `asideDefaultOpen` is a plain optional boolean (the lint
 * refuses it on a page that places no aside).
 */
import { describe, expect, it } from 'vitest';
import { PAGE_TEMPLATE_SLOTS, PageSchema } from './page.zod';

const region = (name: string) => ({ name, components: [{ type: 'record:details' }] });
const page = (regions: unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'fc_profile', label: 'Profile', type: 'record', object: 'fc_fixture_deal', template: 'profile-rail', regions, ...extra,
});

describe('profile-rail aside (ADR-0168 D6)', () => {
  it('places header, sidebar, main and aside', () => {
    expect(PAGE_TEMPLATE_SLOTS['profile-rail']).toEqual(['header', 'sidebar', 'main', 'aside']);
  });

  it('parses an aside region and asideDefaultOpen', () => {
    const r = PageSchema.safeParse(page([region('sidebar'), region('main'), region('aside')], { asideDefaultOpen: true }));
    expect(r.success, JSON.stringify(r.error?.issues ?? [])).toBe(true);
    if (r.success) expect(r.data.asideDefaultOpen).toBe(true);
  });

  it('leaves asideDefaultOpen absent when not written', () => {
    const r = PageSchema.parse(page([region('main')]));
    expect('asideDefaultOpen' in r).toBe(false);
  });

  it('refuses a second aside and a non-boolean asideDefaultOpen', () => {
    expect(PageSchema.safeParse(page([region('main'), region('aside'), region('aside')])).success).toBe(false);
    expect(PageSchema.safeParse(page([region('main')], { asideDefaultOpen: 'yes' })).success).toBe(false);
  });

  it('other templates still refuse an aside they do not place', () => {
    const r = PageSchema.safeParse(page([region('main'), region('aside')]) && { ...page([region('main'), region('aside')]), template: 'header-sidebar-main' });
    expect(r.success).toBe(false);
  });
});
