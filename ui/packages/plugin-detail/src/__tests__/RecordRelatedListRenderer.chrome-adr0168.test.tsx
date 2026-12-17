/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * ADR-0168 D4 — `record:related_list` forwards `collapsible`, `defaultCollapsed`
 * and `filterable` to its inner `RelatedList`, and (AC-L4) a by-parent list
 * (`relationshipValueField`) is still read for itself (objectstack#33609).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import * as React from 'react';
import { RecordContextProvider } from '@object-ui/react';
import { RecordRelatedListRenderer } from '../renderers/record-related-list';

const h = vi.hoisted(() => ({ captured: null as any }));
vi.mock('../RelatedList', () => ({
  RelatedList: (props: any) => {
    h.captured = props;
    return <div data-testid="related-list" />;
  },
}));

const ds = { find: vi.fn(async () => []) };

function renderRelated(schema: Record<string, any>, data?: Record<string, unknown>) {
  return render(
    <RecordContextProvider objectName="account" recordId="ACC-1" data={data as any} dataSource={ds as any}>
      <RecordRelatedListRenderer
        schema={{ objectName: 'deal', relationshipField: 'account', ...schema }}
      />
    </RecordContextProvider>,
  );
}

beforeEach(() => {
  h.captured = null;
});

describe('ADR-0168 D4 — record:related_list chrome keys', () => {
  it('forwards collapsible, defaultCollapsed and filterable', () => {
    renderRelated({ collapsible: true, defaultCollapsed: true, filterable: true });
    expect(h.captured.collapsible).toBe(true);
    expect(h.captured.defaultCollapsed).toBe(true);
    expect(h.captured.filterable).toBe(true);
  });

  it('leaves them off when not authored', () => {
    renderRelated({});
    expect(h.captured.collapsible).toBeFalsy();
    expect(h.captured.defaultCollapsed).toBeFalsy();
    expect(h.captured.filterable).toBeFalsy();
  });
});

describe('ADR-0168 AC-L4 — by-parent list regression pin (objectstack#33609)', () => {
  it('a list keyed by relationshipValueField still reads for itself, scoped by that parent field', () => {
    renderRelated({ relationshipField: 'customer', relationshipValueField: 'code' }, { id: 'ACC-1', code: 'C-9' });
    expect(h.captured).toBeTruthy();
    expect(h.captured.referenceField).toBe('customer');
    expect(h.captured.parentId).toBe('C-9');
    expect(h.captured.api).toBe('deal');
  });
});
