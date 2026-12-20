/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0170 D8 / AC-E11: on an `'open'` page a related list's rows stay read-only:
 * the open mode makes the card an editor, not the lists beside it.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider } from '@object-ui/react';
import { RecordRelatedListRenderer } from '../renderers/record-related-list';
import '../index';

afterEach(cleanup);

describe('AC-E11 — a related list under an open card', () => {
  it('draws its rows as read faces: no input, no editable cell', async () => {
    const rows = [
      { id: 'c1', name: 'Pat Doe', job_title: 'Buyer' },
      { id: 'c2', name: 'Sam Roe', job_title: 'Owner' },
    ];
    const ds = {
      find: vi.fn(async () => ({ data: rows })),
      getObjectSchema: vi.fn(async (name: string) => ({
        name,
        label: name,
        fields: { name: { type: 'text', label: 'Name' }, job_title: { type: 'text', label: 'Job title' }, account: { type: 'lookup', reference: 'account' } },
      })),
    };
    const instance = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, resources: {} });
    await act(async () => {
      render(
        <I18nProvider instance={instance}>
          <InlineEditProvider canEdit mode="open" baseline={{ id: 'ACC-1' }}>
            <RecordContextProvider objectName="account" recordId="ACC-1" data={{ id: 'ACC-1' }} dataSource={ds as never}>
              <RecordRelatedListRenderer schema={{ objectName: 'contact', relationshipField: 'account', columns: ['name', 'job_title'] } as never} />
            </RecordContextProvider>
          </InlineEditProvider>
        </I18nProvider>,
      );
    });
    await waitFor(() => expect(screen.getByText('Pat Doe')).toBeInTheDocument());
    expect(document.querySelectorAll('input, textarea, select, [data-inline-input]')).toHaveLength(0);
  });
});
