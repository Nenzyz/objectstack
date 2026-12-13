/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0160 D2 — `stages[].label` is optional on every path. On a `select`
 * path an absent label falls back to the option's label, then the value; it
 * never renders as "undefined".
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, cleanup, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import '../../index';

const OBJECT = {
  name: 'sp_fixture_mail',
  label: 'Mail',
  fields: {
    state: {
      name: 'state',
      label: 'State',
      type: 'select',
      options: [
        { value: 'draft', label: 'Draft' },
        { value: 'sent', label: 'Sent' },
      ],
    },
  },
};

function mount(stages: unknown[]) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <RecordContextProvider
        objectName="sp_fixture_mail"
        recordId="m1"
        data={{ id: 'm1', state: 'draft' }}
        objectSchema={OBJECT as never}
      >
        <SchemaRenderer schema={{ type: 'record:path', properties: { statusField: 'state', stages } } as never} />
      </RecordContextProvider>
    </I18nProvider>,
  );
}

describe('record:path select stage without label (ADR-0160 D2)', () => {
  afterEach(cleanup);

  it('falls back to the option label, never "undefined"', () => {
    const r = mount([{ value: 'draft' }, { value: 'sent' }]);
    const rows = Array.from(r.container.querySelectorAll('[role="list"]')) as HTMLElement[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const items = within(row).getAllByRole('listitem');
      expect(items.map((i) => (i.textContent ?? '').replace(/[✓✗]/g, '').trim())).toEqual(['Draft', 'Sent']);
      for (const i of items) expect(i.getAttribute('aria-label') ?? '').not.toContain('undefined');
    }
  });

  it('falls back to the value when the option has no label either', () => {
    const r = mount([{ value: 'draft' }, { value: 'archived' }]);
    const row = r.container.querySelector('[role="list"]') as HTMLElement;
    const texts = within(row).getAllByRole('listitem').map((i) => (i.textContent ?? '').replace(/[✓✗]/g, '').trim());
    expect(texts).toEqual(['Draft', 'archived']);
  });
});
