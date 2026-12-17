/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** `profile-rail`: a sticky sidebar rail beside a `main` workspace. */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
import '../../../renderers';
import '@object-ui/react-runtime';
import { isPageRailRegion } from '../page-block-span';

const tile = (id: string) => ({ type: 'statistic', id, label: id, value: 1 });
const region = (name: string) => ({ name, components: [tile(`in-${name}`)] });
const renderPage = (schema: unknown) =>
  render(<ActionProvider><SchemaRenderer schema={schema as never} /></ActionProvider>);

afterEach(() => cleanup());

describe('profile-rail template', () => {
  it('draws data-template, a sticky sidebar aside, and main beside it', () => {
    const { container } = renderPage({ type: 'page', template: 'profile-rail', regions: [region('sidebar'), region('main')] });
    expect(container.querySelector('[data-template="profile-rail"]')).not.toBeNull();
    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain('@3xl/regions:sticky');
    expect(aside!.querySelector('[data-region="sidebar"]')).not.toBeNull();
    expect(container.querySelector('[data-region="main"]')).not.toBeNull();
    expect(container.querySelector('[data-page-refusal]')).toBeNull();
  });

  it('places an aside (ADR-0168 D6): it is drawn as a toggleable column, never refused', () => {
    const { container } = renderPage({ type: 'page', template: 'profile-rail', regions: [region('main'), region('aside')] });
    expect(container.querySelectorAll('[data-page-refusal="unplaced-region"]')).toHaveLength(0);
    // closed by default: no column
    expect(container.querySelector('[data-region="aside"]')).toBeNull();
    expect(container.querySelector('[data-panel-toggle]')).not.toBeNull();
  });

  it('refuses a footer region by name instead of drawing it', () => {
    const { container } = renderPage({ type: 'page', template: 'profile-rail', regions: [region('main'), region('footer')] });
    expect(container.querySelector('[data-region="footer"]')).toBeNull();
    expect(container.querySelectorAll('[data-page-refusal="unplaced-region"]')).toHaveLength(1);
  });

  it('only the sidebar is a rail', () => {
    expect(isPageRailRegion('sidebar', 'profile-rail')).toBe(true);
    expect(isPageRailRegion('aside', 'profile-rail')).toBe(false);
  });
});
