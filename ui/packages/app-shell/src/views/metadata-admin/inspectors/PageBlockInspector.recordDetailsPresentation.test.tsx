// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `record:details` presentation knobs in the Studio block inspector: each is a
 * select over the spec's enum, "Default" removes the key (never `''`), and
 * `columns` is a select of STRINGS (a number is refused at publish).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageSchema } from '@objectstack/spec/ui';

const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]), withPreviewDrafts() { return this; } },
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));

import { PageBlockInspector } from './PageBlockInspector';

afterEach(cleanup);

function draftWith(properties: Record<string, unknown>): Record<string, unknown> {
  return PageSchema.parse({
    name: 'contact_record', label: 'Contact', type: 'record', object: 'contact', template: 'profile-rail',
    regions: [{ name: 'main', components: [{ type: 'record:details', id: 'b1', properties }] }],
  }) as unknown as Record<string, unknown>;
}

function renderInspector(properties: Record<string, unknown>) {
  const onPatch = vi.fn();
  render(
    <PageBlockInspector
      type="page" name="contact_record" draft={draftWith(properties)}
      selection={{ kind: 'block', id: 'regions[0].components[0]' }}
      onPatch={onPatch} onClearSelection={() => {}} readOnly={false} locale={'en-US' as never}
    />,
  );
  return onPatch;
}
const committed = (onPatch: ReturnType<typeof vi.fn>) =>
  (onPatch.mock.calls.at(-1)![0] as any).regions[0].components[0].properties as Record<string, unknown>;

async function pick(label: string, option: string | RegExp) {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('record:details presentation controls', () => {
  it('picking Flat writes properties.presentation = "flat"', async () => {
    const onPatch = renderInspector({});
    await pick('Section style', /Flat/);
    expect(committed(onPatch).presentation).toBe('flat');
  });

  it('picking Default removes the key — absent, not an empty string', async () => {
    const onPatch = renderInspector({ presentation: 'flat', labelLayout: 'inline' });
    await pick('Section style', 'Default');
    const props = committed(onPatch);
    expect('presentation' in props).toBe(false);
    expect(props.labelLayout).toBe('inline');
  });

  it('columns writes the STRING member the spec declares', async () => {
    const onPatch = renderInspector({});
    await pick('Default columns', '3 columns');
    expect(committed(onPatch).columns).toBe('3');
  });

  it('label layout and empty fields write their members', async () => {
    const a = renderInspector({});
    await pick('Label layout', /Inline/);
    expect(committed(a).labelLayout).toBe('inline');
    cleanup();
    const b = renderInspector({});
    await pick('Empty fields', /One toggle above/);
    expect(committed(b).emptyFields).toBe('header-toggle');
  });
});
