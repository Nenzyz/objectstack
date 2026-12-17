/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** ADR-0168 D6 — the aside's choice kept per object (AC-A1 "survives a reload") and AC-A4's page test. */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { PageAsideStateContext } from '@object-ui/components';
import { RecordAsideStateProvider, pageHasAsidePanel } from '../RecordAsideState';

function Probe() {
  const s = React.useContext(PageAsideStateContext)!;
  return (
    <>
      <span data-testid="choice">{String(s.choice)}</span>
      <button data-testid="open" onClick={() => s.onChange('files')} />
      <button data-testid="close" onClick={() => s.onChange(null)} />
    </>
  );
}
const mount = (object: string) => render(<RecordAsideStateProvider objectName={object}><Probe /></RecordAsideStateProvider>);

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('RecordAsideStateProvider (ADR-0168 D6)', () => {
  it('no choice reads undefined; a choice is kept per object and survives a remount (reload)', () => {
    const first = mount('fc_fixture_deal');
    expect(screen.getByTestId('choice').textContent).toBe('undefined');
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.getByTestId('choice').textContent).toBe('files');
    first.unmount();
    mount('fc_fixture_deal');
    expect(screen.getByTestId('choice').textContent).toBe('files');
    cleanup();
    mount('fc_fixture_customer');
    expect(screen.getByTestId('choice').textContent).toBe('undefined');
  });

  it('a closed choice is kept as closed (null), distinct from no choice', () => {
    const first = mount('fc_fixture_deal');
    fireEvent.click(screen.getByTestId('close'));
    first.unmount();
    mount('fc_fixture_deal');
    expect(screen.getByTestId('choice').textContent).toBe('null');
  });
});

describe('pageHasAsidePanel (AC-A4: the default right-column switch is not drawn with an aside)', () => {
  const reg = (name: string) => ({ name, components: [{ type: 'statistic' }] });
  it('true for a profile-rail page placing an aside', () => {
    expect(pageHasAsidePanel({ template: 'profile-rail', regions: [reg('main'), reg('Aside')] })).toBe(true);
  });
  it('false without an aside, on another template, or with an empty aside', () => {
    expect(pageHasAsidePanel({ template: 'profile-rail', regions: [reg('main')] })).toBe(false);
    expect(pageHasAsidePanel({ template: 'default', regions: [reg('main'), reg('aside')] })).toBe(false);
    expect(pageHasAsidePanel({ template: 'profile-rail', regions: [{ name: 'aside', components: [] }] })).toBe(false);
    expect(pageHasAsidePanel(null)).toBe(false);
  });
});
