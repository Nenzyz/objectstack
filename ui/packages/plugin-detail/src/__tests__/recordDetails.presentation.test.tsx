import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { PrintPageProvider } from '@object-ui/react';
import type { DetailViewSection } from '@object-ui/types';
import { DetailSection } from '../DetailSection';
import { DetailView } from '../DetailView';
import { DefaultRecordPageContext } from '../defaultRecordPage';

afterEach(cleanup);

const f = (name: string) => ({ name, label: name });
const sec = (extra: Partial<DetailViewSection> = {}): DetailViewSection => ({ title: 'Identity', fields: [f('a'), f('b')], ...extra });
const data = { a: 'one', b: 'two', c: 'three', d: 'four' };
const faceOf = (c: HTMLElement) => c.querySelector('[data-detail-section-face]')?.getAttribute('data-detail-section-face');

describe('presentation', () => {
  it('no keys → card (backward compatible)', () => {
    const { container } = render(<DetailSection section={sec()} data={data} />);
    expect(faceOf(container)).toBe('card');
  });
  it("'flat' → flat face, no card; a section with showBorder:true is a card", () => {
    const flat = render(<DetailSection section={sec()} data={data} presentation="flat" />);
    expect(faceOf(flat.container)).toBe('frameless');
    expect(flat.container.querySelector('.border-b')).not.toBeNull();
    cleanup();
    const bordered = render(<DetailSection section={sec({ showBorder: true })} data={data} presentation="flat" />);
    expect(faceOf(bordered.container)).toBe('card');
  });
  it('default record page, no key → flat; print + flat → card', () => {
    const d = render(<DefaultRecordPageContext.Provider value><DetailSection section={sec()} data={data} /></DefaultRecordPageContext.Provider>);
    expect(faceOf(d.container)).toBe('frameless');
    cleanup();
    const p = render(<PrintPageProvider value={{} as never}><DetailSection section={sec()} data={data} presentation="flat" /></PrintPageProvider>);
    expect(faceOf(p.container)).toBe('card');
  });
  it('authored flat honours an authored columns: 1', () => {
    const { container } = render(<DetailSection section={sec({ columns: 1, fields: ['a', 'b', 'c', 'd'].map(f) })} data={data} presentation="flat" />);
    expect(container.querySelector('.grid')!.className).toContain('grid-cols-1');
    expect(container.querySelector('.grid')!.className).not.toContain('@sm:grid-cols-2');
  });
});

describe('labelLayout', () => {
  it('absent → stacked wrapper; inline → two-track grid with label before value', () => {
    const stacked = render(<DetailSection section={sec()} data={data} />);
    expect(stacked.container.querySelector('.group.min-w-0.space-y-1\\.5')).not.toBeNull();
    cleanup();
    const inline = render(<DetailSection section={sec()} data={data} labelLayout="inline" />);
    expect(inline.container.querySelector('.group.min-w-0.space-y-1\\.5')).toBeNull();
    const row = inline.container.querySelector('[class*="@[12rem]:grid-cols-[minmax(5rem,40%)_1fr]"]')!;
    expect(row).not.toBeNull();
    expect(row.firstElementChild!.textContent).toBe('a');
    expect(row.textContent).toContain('one');
  });
});

describe('emptyFields', () => {
  const sections: DetailViewSection[] = [
    { title: 'One', fields: ['a', 'b', 'c', 'd'].map(f) },
    { title: 'Two', fields: ['e', 'g', 'h', 'i'].map(f) },
  ];
  const rec = { a: 1, b: 1, c: 1, e: 1, g: 1, h: 1 }; // d and i empty → 1 empty each (25%)
  const view = (emptyFields?: 'per-section' | 'header-toggle' | 'edit-only') =>
    render(<DetailView schema={{ type: 'detail-view', title: 'R', sections, emptyFields, showHeader: false, data: rec } as never} />);
  const toggles = () => screen.queryAllByRole('button', { name: /empty fields?/i });

  it('per-section → one toggle per section (today)', () => {
    view();
    expect(toggles()).toHaveLength(2);
  });
  it('header-toggle → exactly one toggle, counting both sections, revealing both', () => {
    const { container } = view('header-toggle');
    expect(toggles()).toHaveLength(1);
    expect(toggles()[0].textContent).toContain('2');
    expect(container.querySelectorAll('[data-detail-section-face]').length).toBe(2);
    fireEvent.click(toggles()[0]);
    expect(screen.getByRole('button', { name: /hide empty fields/i })).toBeTruthy();
    expect(container.textContent).toContain('d');
  });
  it('edit-only → no toggle in read mode', () => {
    view('edit-only');
    expect(toggles()).toHaveLength(0);
  });
  it('hideEmpty:true all-empty section is hidden under every mode', () => {
    for (const mode of ['per-section', 'header-toggle', 'edit-only'] as const) {
      const { container } = render(
        <DetailSection section={{ title: 'Ghost', hideEmpty: true, fields: [f('x'), f('y')] }} data={{}} emptyFields={mode} />,
      );
      expect(container.textContent).not.toContain('Ghost');
      cleanup();
    }
  });
});
