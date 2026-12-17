/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D6 — the `profile-rail` toggleable `aside` (AC-A1 … AC-A3).
 * Generic fixture: a header (`page:header`) over a `main` whose first block
 * stands for the stage bar, and an `aside` holding one `page:tabs`.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { ActionProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import '../../../renderers';
import '@object-ui/react-runtime';
import { PageAsideStateContext, type PageAsideState } from '../page-aside-state-context';
import { PageHeaderPhoneContext } from '../page-header-phone-context';

const tile = (id: string) => ({ type: 'statistic', id, label: id, value: 1 });
const tabs = {
  type: 'page:tabs',
  items: [
    { label: 'Feed', value: 'feed', icon: 'MessageSquare', children: [tile('in-feed')] },
    { label: 'Files', value: 'files', icon: 'Paperclip', children: [tile('in-files')] },
  ],
};
const page = (extra: Record<string, unknown> = {}, withHeader = true) => ({
  type: 'page',
  template: 'profile-rail',
  ...extra,
  regions: [
    ...(withHeader ? [{ name: 'header', components: [{ type: 'page:header' }] }] : []),
    { name: 'sidebar', components: [tile('in-sidebar')] },
    { name: 'main', components: [tile('stage-bar'), tile('in-main')] },
    { name: 'aside', components: [tabs] },
  ],
});

function renderPage(schema: unknown, state?: PageAsideState) {
  const tree = (
    <ActionProvider>
      <RecordContextProvider
        objectName="fc_fixture_deal"
        recordId="D1"
        data={{ id: 'D1', name: 'Deal one' }}
        objectSchema={{ name: 'fc_fixture_deal', label: 'Deal' }}
        headerSystemActions={[] as never}
      >
        <SchemaRenderer schema={schema as never} />
      </RecordContextProvider>
    </ActionProvider>
  );
  return render(state ? <PageAsideStateContext.Provider value={state}>{tree}</PageAsideStateContext.Provider> : tree);
}

const toggles = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-panel-toggle]'));
const asideColumn = (c: HTMLElement) => c.querySelector('[data-region="aside"]');

afterEach(() => cleanup());

describe('profile-rail aside (ADR-0168 D6)', () => {
  it('AC-A1: draws one toggle per tab at the header row end, above main, and no column while closed', () => {
    const { container } = renderPage(page());
    const buttons = toggles(container);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Feed', 'Files']);
    const group = container.querySelector('[data-panel-toggles]')!;
    expect(group.getAttribute('role')).toBe('group');
    // at the end of the header's action row (the trailing host slot) …
    expect(group.closest('[data-page-header-trailing]')).not.toBeNull();
    // … which comes before every block of main
    const stage = container.querySelector('[data-region="main"]')!;
    expect(group.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // no column, and the tab strip is not drawn
    expect(asideColumn(container)).toBeNull();
    expect(container.querySelector('aside [role="tablist"]')).toBeNull();
    buttons.forEach((b) => expect(b.getAttribute('aria-pressed')).toBe('false'));
  });

  it('FC-FORK-FIX3: the wire shape (page:tabs items under properties) gives one toggle per tab, not one "Aside"', () => {
    const wireTabs = {
      type: 'page:tabs',
      properties: {
        items: [
          { label: 'Feed', value: 'feed', children: [tile('in-feed')] },
          { label: 'Files', value: 'files', children: [tile('in-files')] },
          { label: 'Notes', value: 'notes', children: [tile('in-notes')] },
        ],
      },
    };
    const schema = page();
    (schema.regions as any[]).find((r) => r.name === 'aside').components = [wireTabs];
    const { container } = renderPage(schema);
    const buttons = toggles(container);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Feed', 'Files', 'Notes']);
    // pressing one opens the column on that tab, with no inner tab strip; pressing it again closes it
    fireEvent.click(buttons[1]);
    expect(asideColumn(container)).not.toBeNull();
    expect(asideColumn(container)!.textContent).toContain('in-files');
    expect(asideColumn(container)!.textContent).not.toContain('in-feed');
    expect(container.querySelector('aside [role="tablist"]')).toBeNull();
    fireEvent.click(toggles(container)[1]);
    expect(asideColumn(container)).toBeNull();
  });

  it('AC-A1: pressing a toggle opens that tab beside main; pressing it again closes it', () => {
    const { container } = renderPage(page());
    fireEvent.click(toggles(container)[1]!);
    const column = asideColumn(container)!;
    expect(column).not.toBeNull();
    expect(column.textContent).toContain('in-files');
    expect(column.textContent).not.toContain('in-feed');
    expect(column.closest('[data-aside-column]')!.className).toContain('@3xl/regions:w-');
    expect(toggles(container)[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('aside [role="tablist"]')).toBeNull();
    fireEvent.click(toggles(container)[0]!);
    expect(asideColumn(container)!.textContent).toContain('in-feed');
    fireEvent.click(toggles(container)[0]!);
    expect(asideColumn(container)).toBeNull();
  });

  it('AC-A1: the host-kept choice is read and written through the state context', () => {
    const onChange = vi.fn();
    const { container } = renderPage(page(), { choice: 'files', onChange });
    expect(asideColumn(container)!.textContent).toContain('in-files');
    fireEvent.click(toggles(container)[1]!);
    expect(onChange).toHaveBeenCalledWith(null);
    fireEvent.click(toggles(container)[0]!);
    expect(onChange).toHaveBeenLastCalledWith('feed');
  });

  it('AC-A2: asideDefaultOpen opens the first tab when the reader has made no choice; a made choice (closed) wins', () => {
    expect(asideColumn(renderPage(page({ asideDefaultOpen: true })).container)!.textContent).toContain('in-feed');
    cleanup();
    const closed = renderPage(page({ asideDefaultOpen: true }), { choice: null, onChange: () => {} });
    expect(asideColumn(closed.container)).toBeNull();
  });

  it('AC-A2: a profile-rail page without an aside is unchanged — no toggles, no aside column', () => {
    const schema = { ...page(), regions: page().regions.filter((r) => r.name !== 'aside') };
    const { container } = renderPage(schema);
    expect(toggles(container)).toHaveLength(0);
    expect(container.querySelector('[data-aside-column]')).toBeNull();
    expect(container.querySelector('[data-page-refusal]')).toBeNull();
  });

  it('a page with no header draws the group on its own row above the body', () => {
    const { container } = renderPage(page({}, false));
    const group = container.querySelector('[data-panel-toggles]')!;
    expect(group).not.toBeNull();
    expect(group.closest('[data-page-header-trailing]')).toBeNull();
    const row = group.closest('[data-aside-toggle-row]')!;
    expect(row.compareDocumentPosition(container.querySelector('[data-region="main"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('any other aside content gets one toggle named after the region', () => {
    const schema = { ...page(), regions: page().regions.map((r) => (r.name === 'aside' ? { name: 'aside', components: [tile('plain')] } : r)) };
    const { container } = renderPage(schema);
    expect(toggles(container).map((b) => b.getAttribute('aria-label'))).toEqual(['Aside']);
    fireEvent.click(toggles(container)[0]!);
    expect(asideColumn(container)!.textContent).toContain('plain');
  });

  it('AC-A3: the open column stacks under main at a narrow width (container-width classes) and the toggles stay in the header row', () => {
    const { container } = renderPage(page(), { choice: 'feed', onChange: () => {} });
    const col = container.querySelector('[data-aside-column]')!;
    // stacked: full width by default, fixed only from the layout's own @3xl; ordered after main
    expect(col.className).toContain('w-full');
    expect(col.className).toContain('@3xl/regions:w-');
    expect(col.className).toContain('@3xl/regions:shrink-0');
    const main = container.querySelector('[data-region="main"]')!;
    expect(main.compareDocumentPosition(col) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-page-header-trailing] [data-panel-toggles]')).not.toBeNull();
  });
});

describe('profile-rail aside on the phone host face (ADR-0168 D6, review F3)', () => {
  function PhoneHost({ schema }: { schema: unknown }) {
    const [bar, setBar] = React.useState<HTMLDivElement | null>(null);
    const face = React.useMemo(() => ({ actionBar: bar }), [bar]);
    return (
      <ActionProvider>
        <RecordContextProvider
          objectName="fc_fixture_deal"
          recordId="D1"
          data={{ id: 'D1', name: 'Deal one' }}
          objectSchema={{ name: 'fc_fixture_deal', label: 'Deal' }}
          headerSystemActions={[] as never}
        >
          <PageHeaderPhoneContext.Provider value={face}>
            <SchemaRenderer schema={schema as never} />
          </PageHeaderPhoneContext.Provider>
        </RecordContextProvider>
        <div ref={setBar} data-testid="bar" />
      </ActionProvider>
    );
  }

  it('draws the toggles in the host bottom bar, and opening one draws the aside below main', async () => {
    const { container, findByTestId } = render(<PhoneHost schema={page()} />);
    const bar = await findByTestId('bar');
    await vi.waitFor(() => expect(bar.querySelectorAll('[data-panel-toggle]').length).toBe(2));
    expect(container.querySelector('[data-aside-column]')).toBeNull();
    fireEvent.click(bar.querySelector<HTMLElement>('[data-panel-toggle]')!);
    const column = container.querySelector('[data-aside-column]')!;
    expect(column).not.toBeNull();
    const main = container.querySelector('[data-region="main"], [data-region-name="main"]') ?? container.querySelector('.flex-1.min-w-0');
    // Document order: main first, aside after it (the row stacks at narrow container widths).
    expect(main!.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
