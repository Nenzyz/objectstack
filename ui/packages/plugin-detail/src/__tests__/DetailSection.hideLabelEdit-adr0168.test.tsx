/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D1 `hideLabel`, edit half (AC-D6): read mode draws no caption row
 * and names the cell by its caption; inline-edit mode draws the caption, since
 * an input needs a visible label.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DetailSection } from '../DetailSection';
import type { DetailViewSection } from '@object-ui/types';

const objectSchema = { fields: { title: { type: 'text', label: 'Title' } } };
const section = { fields: [{ name: 'title', label: 'Headline', labelAuthored: true, hideLabel: true, entry: true }] } as DetailViewSection;
const data = { title: 'Hello' };

describe('hideLabel in edit mode (ADR-0168 D1)', () => {
  it('read: no caption row, the cell keeps the caption as its accessible name', () => {
    render(<DetailSection section={section} data={data} objectSchema={objectSchema} />);
    expect(screen.queryByText('Headline')).toBeNull();
    expect(screen.getByRole('group', { name: 'Headline' })).toBeInTheDocument();
  });

  it('edit: the caption is drawn above the input', () => {
    render(<DetailSection section={section} data={data} objectSchema={objectSchema} isEditing />);
    expect(screen.getByText('Headline')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Headline' })).toBeNull();
  });
});
