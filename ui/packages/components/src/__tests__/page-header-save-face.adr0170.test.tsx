/**
 * ADR-0170 D3 (AC-E6): while a change is pending on an `'open'` page the
 * `page:header` action row leads with the session's Save and Cancel, outside the
 * `maxVisible` budget; the refusal of the last save renders directly under the
 * header; and the header reports whether its Save is in view (Q3).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import {
  ActionProvider,
  RecordContextProvider,
  InlineEditProvider,
  useInlineEdit,
  usePublishInlineEditFace,
  useInlineEditHeaderState,
} from '@object-ui/react';
import '../renderers/layout/containers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const HeaderComponent = ComponentRegistry.get('page:header')!;
function PageHeader({ schema }: { schema: any }) {
  return <HeaderComponent schema={schema} />;
}

const calls = { save: vi.fn(), cancel: vi.fn() };

/** Stands where the sticky bar stands: publishes the session's face. */
function Publisher({ error, blockedReason }: { error?: string | null; blockedReason?: string }) {
  const inline = useInlineEdit()!;
  usePublishInlineEditFace(
    inline.holdsDraft && inline.mode === 'open'
      ? {
          saving: false,
          saveBlocked: !!blockedReason,
          saveBlockedReason: blockedReason,
          error: error ?? null,
          refusal: error ? [{ message: error }] : [],
        }
      : null,
    calls,
  );
  return null;
}

function Probe() {
  const inline = useInlineEdit()!;
  const header = useInlineEditHeaderState();
  return (
    <>
      <button onClick={() => inline.setField('name', 'Beta')}>stage</button>
      <span data-testid="header-state">{JSON.stringify(header)}</span>
    </>
  );
}

const actions = ['a1', 'a2', 'a3', 'a4'].map((n) => ({ name: n, label: n.toUpperCase(), locations: ['record_header'] }));

function mount(opts: { mode?: 'open' | 'session'; error?: string; blockedReason?: string; schema?: any; actions?: any[] } = {}) {
  return render(
    <ActionProvider>
      <RecordContextProvider
        objectName="proj"
        recordId="1"
        data={{ id: '1', name: 'Alpha' }}
        objectSchema={{ name: 'proj', label: 'Project' }}
        headerSystemActions={opts.actions ?? actions}
      >
        <InlineEditProvider canEdit mode={opts.mode ?? 'open'} baseline={{ id: '1', name: 'Alpha' }}>
          <Probe />
          <Publisher error={opts.error} blockedReason={opts.blockedReason} />
          <PageHeader schema={opts.schema ?? { type: 'page:header', title: 'Project', maxVisible: 1 }} />
        </InlineEditProvider>
      </RecordContextProvider>
    </ActionProvider>,
  );
}

describe('page:header Save and Cancel (AC-E6)', () => {
  it('draws neither on a clean open card', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(document.querySelector('[data-inline-edit-face="header"]')).toBeNull();
  });

  it('leads the row while dirty, outside maxVisible, and never folds into the overflow', () => {
    mount();
    const inlineBefore = screen.getAllByRole('button', { name: /^A\d$/ }).length;
    fireEvent.click(screen.getByText('stage'));
    const toolbar = screen.getByRole('toolbar', { name: /Page header actions/i });
    const group = toolbar.querySelector('[data-inline-edit-face="header"]')!;
    expect(group).not.toBeNull();
    expect(toolbar.firstElementChild).toBe(group);
    expect(group.querySelector('button')!.textContent).toMatch(/Save/);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    // the pair takes none of the action budget: the same actions stay inline
    expect(screen.getAllByRole('button', { name: /^A\d$/ })).toHaveLength(inlineBefore);
    // and it is never in the overflow menu
    expect(screen.queryByRole('menuitem', { name: /Save|Cancel/ })).toBeNull();
  });

  it('runs the session commands the bar published', () => {
    mount();
    fireEvent.click(screen.getByText('stage'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls.cancel).toHaveBeenCalledTimes(1);
  });

  it('draws the row even when the header has no other action', () => {
    mount({ actions: [] });
    fireEvent.click(screen.getByText('stage'));
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it("draws nothing of the kind in 'session' mode", () => {
    mount({ mode: 'session' });
    fireEvent.click(screen.getByText('stage'));
    expect(document.querySelector('[data-inline-edit-face="header"]')).toBeNull();
  });

  it('disables Save with the lock reason while a lock holds, keeping Cancel', () => {
    mount({ blockedReason: 'Locked for approval' });
    fireEvent.click(screen.getByText('stage'));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('alert').textContent).toMatch(/Locked for approval/);
  });
});

describe('the refusal under the header (AC-E6)', () => {
  it('renders the refusal directly after the header while dirty', () => {
    mount({ error: 'Amount must be positive' });
    fireEvent.click(screen.getByText('stage'));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/Amount must be positive/);
    const header = document.querySelector('header')!;
    expect(header.nextElementSibling).toBe(alert);
  });

  it('draws no alert when nothing was refused', () => {
    mount();
    fireEvent.click(screen.getByText('stage'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the header reports whether its Save is in view (Q3)', () => {
  const state = () => JSON.parse(screen.getByTestId('header-state').textContent!);

  it('is mounted and in view where nothing can observe (no IntersectionObserver)', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    mount();
    expect(state()).toEqual({ mounted: true, saveVisible: true });
    fireEvent.click(screen.getByText('stage'));
    expect(state()).toEqual({ mounted: true, saveVisible: true });
  });

  it('turns saveVisible false when the group scrolls out of view, and true when it returns', () => {
    let notify: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    class FakeObserver {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { notify = cb; }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    mount();
    fireEvent.click(screen.getByText('stage'));
    act(() => notify([{ isIntersecting: false }]));
    expect(state()).toEqual({ mounted: true, saveVisible: false });
    act(() => notify([{ isIntersecting: true }]));
    expect(state().saveVisible).toBe(true);
  });

  it("a 'session' page never marks a header face mounted", () => {
    mount({ mode: 'session' });
    expect(state().mounted).toBe(false);
  });
});
