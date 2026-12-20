/**
 * ADR-0170 D9 / AC-E13: focus order follows the visual reading order. On the
 * `profile-rail` template that is the header (the highlights), then the rail,
 * then the main column, then the active tab inside it; the template keeps DOM
 * order equal to visual order and no positive `tabindex` reorders it.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
import '../../../renderers';
import '@object-ui/react-runtime';

ComponentRegistry.register(
  'focus-probe',
  ({ schema }: { schema: { id: string } }) => <button data-probe={schema.id}>{schema.id}</button>,
  { namespace: 'test', skipFallback: true, label: 'Focus probe', category: 'layout' },
);

afterEach(() => cleanup());

const probe = (id: string) => ({ type: 'test:focus-probe', id });

describe('profile-rail focus order (AC-E13)', () => {
  it('is highlights, rail, main, then the active tab', () => {
    const { container } = render(
      <ActionProvider>
        <SchemaRenderer
          schema={{
            type: 'page',
            template: 'profile-rail',
            regions: [
              { name: 'main', components: [probe('main-body'), probe('tab-active')] },
              { name: 'sidebar', components: [probe('rail')] },
              { name: 'header', components: [probe('highlights')] },
            ] as never,
          } as never}
        />
      </ActionProvider>,
    );
    const body = container.querySelector('[data-template="profile-rail"]')!;
    const order = Array.from(body.querySelectorAll('[data-probe]')).map((el) => el.getAttribute('data-probe'));
    expect(order).toEqual(['highlights', 'rail', 'main-body', 'tab-active']);
    // nothing reorders the visual flow away from the DOM, and nothing jumps the Tab queue
    expect(body.querySelector('[class*="order-"], [class*="flex-row-reverse"], [class*="flex-col-reverse"]')).toBeNull();
    expect(Array.from(body.querySelectorAll('[tabindex]')).filter((el) => Number(el.getAttribute('tabindex')) > 0)).toHaveLength(0);
  });
});
