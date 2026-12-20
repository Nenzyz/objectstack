/**
 * ADR-0170 D2 (AC-E5, AC-E8): the header's `disableDuringInlineEdit` greying
 * reads `holdsDraft`. On an `'open'` page the inputs are drawn from mount, so a
 * clean card must leave the action enabled and a staged change must grey it.
 * In `'session'` mode it follows `editing`, as it always did.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider, InlineEditProvider, useInlineEdit } from '@object-ui/react';
import '../renderers/layout/containers';

function PageHeader({ schema }: { schema: any }) {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- registered component, stable
  return <Component schema={schema} />;
}

function Stage() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.setField('name', 'Beta')}>stage</button>
      <button onClick={() => inline.cancel()}>discard</button>
    </>
  );
}

const action = { name: 'convert', locations: ['record_header'], label: 'Convert', disableDuringInlineEdit: true };

function mount(mode: 'open' | 'session', actions: any[] = [action]) {
  return render(
    <ActionProvider>
      <RecordContextProvider
        objectName="proj"
        recordId="1"
        data={{ id: '1', name: 'Alpha' }}
        objectSchema={{ name: 'proj', label: 'Project' }}
        headerSystemActions={actions}
      >
        <InlineEditProvider canEdit mode={mode} baseline={{ id: '1', name: 'Alpha' }}>
          <Stage />
          <PageHeader schema={{ type: 'page:header', title: 'Project' }} />
        </InlineEditProvider>
      </RecordContextProvider>
    </ActionProvider>,
  );
}

describe('page:header disableDuringInlineEdit on an open card (ADR-0170 D2)', () => {
  it('stays enabled on a clean open card, though inputs are drawn', () => {
    mount('open');
    expect(screen.getByRole('button', { name: /Convert/i })).toBeEnabled();
  });

  it('greys while a change is pending and recovers after Cancel', () => {
    mount('open');
    fireEvent.click(screen.getByText('stage'));
    expect(screen.getByRole('button', { name: /Convert/i })).toBeDisabled();
    fireEvent.click(screen.getByText('discard'));
    expect(screen.getByRole('button', { name: /Convert/i })).toBeEnabled();
  });

  it("in 'session' mode a clean card is not greyed either (unchanged)", () => {
    mount('session');
    expect(screen.getByRole('button', { name: /Convert/i })).toBeEnabled();
  });
});

describe('"Edit in form" in the more-actions menu (ADR-0170 D4, AC-E7)', () => {
  const editInForm = {
    name: 'sys_edit', label: 'Edit in form', locations: ['record_header'], component: 'action:menu', disableDuringInlineEdit: true,
  };
  const openMenu = async () => {
    const trigger = screen.getByRole('button', { name: /More actions/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return waitFor(() => screen.getByRole('menuitem', { name: /Edit in form/i }));
  };

  it('is offered, enabled, on a clean open card', async () => {
    mount('open', [editInForm]);
    expect(screen.queryByRole('button', { name: /^Edit in form$/i })).toBeNull();
    const item = await openMenu();
    expect(item.getAttribute('aria-disabled')).not.toBe('true');
    expect(item.hasAttribute('data-disabled')).toBe(false);
  });

  it('is disabled while a change is pending', async () => {
    mount('open', [editInForm]);
    fireEvent.click(screen.getByText('stage'));
    const item = await openMenu();
    expect(item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('data-disabled')).toBe(true);
  });
});
