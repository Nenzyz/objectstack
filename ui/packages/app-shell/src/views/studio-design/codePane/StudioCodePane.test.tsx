// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The docked pane's rendering (ADR-0157, F-CD3), over the plain-textarea fallback (no Monaco in jsdom).
 *   CD-AC3  a docked column with its own test id, beside the canvas, not a sheet ... "docked"
 *   CD-AC6  the notice names the refusal kind and file:line ......................... "notice"
 *   CD-AC7  diagnostics are listed with their line and column ....................... "diagnostics"
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StudioCodePane, noticeText } from './StudioCodePane';
import type { CodePaneState } from './useStudioCodePane';

vi.mock('../../metadata-admin/useMonacoFallback.js', () => ({ useMonacoFallback: () => ['unavailable', { current: null }] }));
afterEach(cleanup);

const state = (over: Partial<CodePaneState> = {}): CodePaneState => ({
  held: true, path: 'src/p.page.ts', packageId: 'fixture.pkg', text: "row('a', ['x'])", paneDirty: false, saving: false,
  diagnostics: [], evaluating: false, notice: null, typings: {}, onTextChange: vi.fn(), save: vi.fn(async () => undefined), reload: vi.fn(async () => undefined), dismissNotice: vi.fn(), ...over,
});

describe('StudioCodePane', () => {
  it('docked: an aside beside the canvas, with the path and the file text', () => {
    render(<StudioCodePane pane={state()} locale="en" />);
    const pane = screen.getByTestId('studio-code-pane');
    expect(pane.tagName).toBe('ASIDE');
    expect(screen.getByTestId('studio-code-pane-path')).toHaveTextContent('src/p.page.ts');
    expect(screen.getByTestId('studio-code-pane-textarea')).toHaveValue("row('a', ['x'])");
    expect(pane.closest('[role="dialog"]')).toBeNull();
  });
  it('typing reports the new text', () => {
    const s = state();
    render(<StudioCodePane pane={s} locale="en" />);
    fireEvent.change(screen.getByTestId('studio-code-pane-textarea'), { target: { value: 'next' } });
    expect(s.onTextChange).toHaveBeenCalledWith('next');
  });
  it('Save is enabled only for unsaved, error-free text, and calls save', () => {
    const clean = state();
    const { rerender } = render(<StudioCodePane pane={clean} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-save')).toBeDisabled();
    const dirty = state({ paneDirty: true });
    rerender(<StudioCodePane pane={dirty} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-unsaved')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('studio-code-pane-save'));
    expect(dirty.save).toHaveBeenCalled();
    rerender(<StudioCodePane pane={state({ paneDirty: true, diagnostics: [{ message: 'x', start: 0, end: 1, line: 1, column: 1 }] })} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-save')).toBeDisabled();
  });
  it('notice: names the refusal kind and path:line, and can be dismissed', () => {
    const s = state({ notice: { kind: 'refused', refusals: [{ kind: 'computed', reason: 'built by map', path: 'src/p.page.ts', line: 7 }] } });
    render(<StudioCodePane pane={s} locale="en" />);
    const n = screen.getByTestId('studio-code-pane-notice');
    expect(n).toHaveTextContent('computed');
    expect(n).toHaveTextContent('src/p.page.ts:7');
    fireEvent.click(screen.getByText('Dismiss'));
    expect(s.dismissNotice).toHaveBeenCalled();
  });
  it('diagnostics: listed with line and column', () => {
    render(<StudioCodePane pane={state({ diagnostics: [{ message: "Cannot find name 'sectoin'.", start: 4, end: 11, line: 3, column: 5 }] })} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-diagnostics')).toHaveTextContent("3:5 Cannot find name 'sectoin'.");
  });
  it('Save waits while the text is still being evaluated (F5)', () => {
    render(<StudioCodePane pane={state({ paneDirty: true, evaluating: true })} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-save')).toBeDisabled();
  });
  it('a stale-source notice says nothing was written and offers Reload from file (F2)', () => {
    const s = state({ paneDirty: true, notice: { kind: 'stale' } });
    render(<StudioCodePane pane={s} locale="en" />);
    expect(screen.getByTestId('studio-code-pane-notice')).toHaveTextContent(/changed .*nothing was written/i);
    fireEvent.click(screen.getByTestId('studio-code-pane-reload'));
    expect(s.reload).toHaveBeenCalled();
  });
  it('noticeText covers every kind', () => {
    expect(noticeText({ kind: 'stale' }, 'en')).toMatch(/nothing was written/i);
    expect(noticeText({ kind: 'pane-errors' }, 'en')).toMatch(/Fix the errors/);
    expect(noticeText({ kind: 'unreadable' }, 'en')).toMatch(/does not evaluate/);
    expect(noticeText({ kind: 'error', message: 'boom' }, 'en')).toMatch(/boom/);
  });
});
