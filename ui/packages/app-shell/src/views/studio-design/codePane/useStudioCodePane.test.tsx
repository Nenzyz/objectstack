// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The code pane's controller (ADR-0157, F-CD3, F-CD4), against a FIXTURE codec client: a toy vocabulary
 * (`row('name', ['a', 'b'])`), no real package.
 *
 *   CD-AC1  no codec -> the pane stays absent ............................... "absent"
 *   CD-AC2  typings are fetched for the holder package ..................... "typings"
 *   CD-AC4  canvas edit -> apply -> write; the pane shows the file text ..... "canvas edit"
 *   CD-AC5  pane edit -> evaluate -> draft; Save -> write; HMR -> discard .... "pane edit", "after the reload"
 *   CD-AC6  refused edit -> notice with kind and path:line; file unchanged ... "refusal"
 *   CD-AC7  diagnostics shown, no draft written ............................. "diagnostics"
 *   CD-AC8  a dev event re-reads the item ................................... "dev events"
 */

import { describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useStudioCodePane, bodiesAgree, type CodePaneClient } from './useStudioCodePane';

const FILE = "row('a', ['x', 'y'])";
const bodyOf = (text: string) => ({ fields: [...text.matchAll(/'(\w)'/g)].map((m) => m[1]).filter((f) => f !== 'a') });

const stale = () => Object.assign(new Error('changed since read'), { status: 409, code: 'STALE_SOURCE' });

function fixture(opts: { held?: boolean; refuse?: boolean; applyDelayMs?: number } = {}) {
  let file = FILE;
  const writes: string[] = [];
  const bases: string[] = [];
  const concurrent = { now: 0, max: 0 };
  const listeners: Array<(e: any) => void> = [];
  const client: CodePaneClient = {
    designSource: vi.fn(async () => (opts.held === false ? null : { language: 'typescript' as const, path: 'src/p.page.ts', text: file, packageId: 'fixture.pkg', anchors: [] })),
    designTypings: vi.fn(async () => ({ 'file:///toy.d.ts': 'declare function row(n: string, f: string[]): unknown;' })),
    designEvaluate: vi.fn(async (_t, _n, text) =>
      text.includes('!!') ? { ok: false as const, diagnostics: [{ message: 'syntax', start: 0, end: 2, line: 1, column: 1 }] } : { ok: true as const, body: bodyOf(text) }),
    designApply: vi.fn(async (_t, _n, before: any, after: any, base: string) => {
      concurrent.now += 1; concurrent.max = Math.max(concurrent.max, concurrent.now);
      if (opts.applyDelayMs) await new Promise((r) => setTimeout(r, opts.applyDelayMs));
      concurrent.now -= 1;
      if (base !== file) throw stale();
      return opts.refuse
        ? { path: 'src/p.page.ts', text: file, applied: [], refused: [{ kind: 'computed', reason: 'fields come from .map', path: 'src/p.page.ts', line: 7 }] }
        : (() => {
            // A real diff, spliced onto the file as it is NOW: remove what `before` had and `after` lacks, add what `after` has and `before` lacked.
            const cur = [...file.matchAll(/'(\w)'/g)].map((m) => m[1]).filter((f) => f !== 'a');
            const out = cur.filter((f) => !(before.fields.includes(f) && !after.fields.includes(f)));
            for (const f of after.fields) if (!before.fields.includes(f) && !out.includes(f)) out.push(f);
            return { path: 'src/p.page.ts', text: `row('a', [${out.map((f) => `'${f}'`).join(', ')}])`, applied: ['edit'], refused: [] };
          })();
    }),
    designWrite: vi.fn(async (_t, _n, text, base: string) => { if (base !== file) throw stale(); bases.push(base); writes.push(text); file = text; return { path: 'src/p.page.ts' }; }),
    subscribeDevEvents: vi.fn((l) => { listeners.push(l); return () => { listeners.splice(listeners.indexOf(l), 1); }; }),
  };
  return { client, writes, bases, concurrent, listeners, setFile: (t: string) => { file = t; } };
}

function setup(f: ReturnType<typeof fixture>, over: Record<string, unknown> = {}) {
  const applyBody = vi.fn();
  const discardDraft = vi.fn(async () => undefined);
  const readServed = vi.fn(async () => bodyOf(FILE));
  const initial = { draft: bodyOf(FILE) as unknown, dirty: false };
  const hook = renderHook((p: { draft: unknown; dirty: boolean }) =>
    useStudioCodePane({ client: f.client, type: 'page', name: 'p', enabled: true, draft: p.draft, dirty: p.dirty, applyBody, readServed, discardDraft, debounceMs: { canvas: 5, pane: 5 }, ...over }), { initialProps: initial });
  return { ...hook, applyBody, discardDraft, readServed };
}

describe('absent (CD-AC1)', () => {
  it('a client answering no source leaves the pane absent', async () => {
    const f = fixture({ held: false });
    const { result } = setup(f);
    await waitFor(() => expect(f.client.designSource).toHaveBeenCalled());
    expect(result.current.held).toBe(false);
    expect(f.client.designTypings).not.toHaveBeenCalled();
  });
  it('a client whose source read throws (or has no such method) leaves the pane absent, without an unhandled rejection', async () => {
    const f = fixture();
    (f.client.designSource as any).mockRejectedValue(new TypeError('c.designSource is not a function'));
    const { result } = setup(f);
    await waitFor(() => expect(f.client.designSource).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.held).toBe(false);
  });
  it('disabled (not a page or view, or no client) makes no request at all', async () => {
    const f = fixture();
    renderHook(() => useStudioCodePane({ client: f.client, type: 'dashboard', name: 'p', enabled: false, draft: {}, dirty: false, applyBody: vi.fn(), readServed: vi.fn(), discardDraft: vi.fn() }));
    renderHook(() => useStudioCodePane({ client: null, type: 'page', name: 'p', enabled: true, draft: {}, dirty: false, applyBody: vi.fn(), readServed: vi.fn(), discardDraft: vi.fn() }));
    await new Promise((r) => setTimeout(r, 20));
    expect(f.client.designSource).not.toHaveBeenCalled();
  });
});

describe('typings (CD-AC2)', () => {
  it('fetches the holder package typings once the source answers', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    await waitFor(() => expect(result.current.typings['file:///toy.d.ts']).toContain('declare function row'));
    expect(f.client.designTypings).toHaveBeenCalledWith('fixture.pkg');
    expect(result.current.text).toBe(FILE);
    expect(result.current.path).toBe('src/p.page.ts');
  });
});

describe('canvas edit (CD-AC4, D1)', () => {
  it('apply then write: the pane shows the file text and the file on disk equals it', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true }); // the author removed field x on the canvas
    await waitFor(() => expect(f.writes).toEqual(["row('a', ['y'])"]));
    expect(result.current.text).toBe("row('a', ['y'])");
    expect(result.current.notice).toBeNull();
    expect(f.client.designApply).toHaveBeenCalledWith('page', 'p', { fields: ['x', 'y'] }, { fields: ['y'] }, FILE);
  });
  it('a pristine canvas (dirty false) never applies anything', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(f.client.designApply).not.toHaveBeenCalled();
  });
});

describe('concurrent source edits (F2, review CD2)', () => {
  it('writes carry the text the pane last read as the base, and the base moves with each write', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.writes).toHaveLength(1));
    expect(f.bases).toEqual([FILE]);
    expect((f.client.designApply as any).mock.calls[0][4]).toBe(FILE);
    act(() => result.current.onTextChange("row('a', ['q'])"));
    await waitFor(() => expect(result.current.paneDirty).toBe(true));
    await waitFor(() => expect(result.current.evaluating).toBe(false));
    await act(async () => { await result.current.save(); });
    expect(f.bases).toEqual([FILE, "row('a', ['y'])"]);
  });
  it('Save after an outside edit is refused as a conflict: nothing is written and the pane text is kept', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a', ['mine'])"));
    await waitFor(() => expect(result.current.evaluating).toBe(false));
    f.setFile("row('a', ['IDE'])");
    await act(async () => { await result.current.save(); });
    expect(f.writes).toEqual([]);
    expect(result.current.notice).toEqual({ kind: 'stale' });
    expect(result.current.text).toBe("row('a', ['mine'])");
    // The author takes the file's version: reload.
    await act(async () => { await result.current.reload(); });
    expect(result.current.text).toBe("row('a', ['IDE'])");
    expect(result.current.paneDirty).toBe(false);
  });
  it('a canvas edit after an outside edit shows the conflict and writes nothing', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['IDE'])");
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(result.current.notice).toEqual({ kind: 'stale' }));
    expect(f.writes).toEqual([]);
  });
});

describe('races (F4, review CD2)', () => {
  it('two canvas edits never apply concurrently; the second runs after the first, from the file the first wrote', async () => {
    const f = fixture({ applyDelayMs: 60 });
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.client.designApply).toHaveBeenCalledTimes(1)); // edit 1 in flight
    rerender({ draft: { fields: ['y', 'z'] }, dirty: true }); // edit 2 arrives meanwhile
    await waitFor(() => expect(f.writes).toHaveLength(2), { timeout: 3000 });
    expect(f.concurrent.max).toBe(1);
    const second = (f.client.designApply as any).mock.calls[1];
    expect(second[2]).toEqual({ fields: ['y'] }); // before = the body edit 1 produced, not the original
    expect(second[3]).toEqual({ fields: ['y', 'z'] });
    expect(result.current.text).toBe("row('a', ['y', 'z'])");
    expect(result.current.notice).toBeNull();
  });
  it('a read that started before a write and answers after it is dropped', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    let release: (v: any) => void = () => {};
    (f.client.designSource as any).mockImplementationOnce(() => new Promise((r) => { release = r; }));
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'r', timestamp: 1 }))); // read in flight, will answer with the OLD file
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.writes).toHaveLength(1));
    release({ language: 'typescript', path: 'src/p.page.ts', text: FILE, packageId: 'fixture.pkg', anchors: [] });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.text).toBe("row('a', ['y'])");
  });
});

describe('Save waits for evaluation (F5, review CD2)', () => {
  it('Save while the typed text is still being evaluated evaluates it first and writes only a text that evaluates', async () => {
    const f = fixture();
    const { result } = setup(f, { debounceMs: { canvas: 5, pane: 400 } });
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a' !!"));
    expect(result.current.evaluating).toBe(true);
    await act(async () => { await result.current.save(); });
    expect(f.writes).toEqual([]);
    expect(result.current.diagnostics).toHaveLength(1);
    expect(result.current.evaluating).toBe(false);
  });
  it('a good text saved at once is written after its own evaluation', async () => {
    const f = fixture();
    const { result } = setup(f, { debounceMs: { canvas: 5, pane: 400 } });
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a', ['k'])"));
    await act(async () => { await result.current.save(); });
    expect(f.writes).toEqual(["row('a', ['k'])"]);
  });
});

describe('the draft is discarded only on an exact match (F6, review CD2)', () => {
  it('bodiesAgree is two-way: a key only the served item has is a difference', () => {
    expect(bodiesAgree({ a: 1 }, { a: 1, description: 'old' })).toBe(false); // the draft removed `description`
    expect(bodiesAgree({ a: 1, description: 'x' }, { a: 1 })).toBe(false);
    expect(bodiesAgree({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(bodiesAgree({ a: [1, 2] }, { a: [1] })).toBe(false);
  });
  it('platform stamps (_…) and undefined keys do not count', () => {
    expect(bodiesAgree({ a: 1 }, { a: 1, _packageId: 'p' })).toBe(true);
    expect(bodiesAgree({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });
  it('a served item that still carries a key the draft removed keeps the draft', async () => {
    const f = fixture();
    const { result, rerender, discardDraft, readServed } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.writes).toHaveLength(1));
    readServed.mockResolvedValue({ fields: ['y'], description: 'stale' } as unknown as { fields: string[] });
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'r', timestamp: 2 })));
    await new Promise((r) => setTimeout(r, 40));
    expect(discardDraft).not.toHaveBeenCalled();
  });
});

describe('an outside edit is never reverted by the next canvas edit (re-review R2)', () => {
  it('after an HMR re-read adopts an outside edit, a canvas edit applies ONLY the author\'s change onto the new file', async () => {
    const f = fixture();
    const { result, rerender, applyBody } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['x', 'y', 'Z'])"); // an IDE edit adds Z
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'artifact-file-changed', timestamp: 1 })));
    await waitFor(() => expect(result.current.text).toBe("row('a', ['x', 'y', 'Z'])"));
    rerender({ draft: { fields: ['y'] }, dirty: true }); // the canvas, still showing x,y, loses x
    await waitFor(() => expect(f.writes).toHaveLength(1));
    // The diff is canvas-origin -> canvas-now (x removed), not file-now -> canvas-now (which would also remove Z).
    const call = (f.client.designApply as any).mock.calls[0];
    expect(call[2]).toEqual({ fields: ['x', 'y'] });
    expect(call[3]).toEqual({ fields: ['y'] });
    expect(f.writes[0]).toBe("row('a', ['y', 'Z'])");
    // The canvas is rebased onto the merged body so it shows the outside edit too.
    expect(applyBody).toHaveBeenLastCalledWith({ fields: ['y', 'Z'] });
  });
  it('a 409 on a canvas edit, then Reload: the edit is applied onto the reloaded file, keeping the outside edit', async () => {
    const f = fixture();
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['x', 'y', 'Z'])"); // the outside edit, before the hook has seen it
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(result.current.notice).toEqual({ kind: 'stale' }));
    expect(f.writes).toEqual([]);
    await act(async () => { await result.current.reload(); });
    await waitFor(() => expect(f.writes).toEqual(["row('a', ['y', 'Z'])"]));
    expect(result.current.notice).toBeNull();
  });
});

describe('refusal (CD-AC6, D1)', () => {
  it('names kind and path:line, writes nothing, keeps the pane text', async () => {
    const f = fixture({ refuse: true });
    const { result, rerender } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(result.current.notice).not.toBeNull());
    expect(result.current.notice).toMatchObject({ kind: 'refused', refusals: [{ kind: 'computed', path: 'src/p.page.ts', line: 7 }] });
    expect(f.writes).toEqual([]);
    expect(result.current.text).toBe(FILE);
    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
  });
});

describe('pane edit (CD-AC5)', () => {
  it('evaluate -> the canvas draft; nothing written until Save; Save writes', async () => {
    const f = fixture();
    const { result, applyBody } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a', ['y', 'x'])"));
    await waitFor(() => expect(applyBody).toHaveBeenCalledWith({ fields: ['y', 'x'] }));
    expect(f.writes).toEqual([]);
    expect(result.current.paneDirty).toBe(true);
    await act(async () => { await result.current.save(); });
    expect(f.writes).toEqual(["row('a', ['y', 'x'])"]);
    expect(result.current.paneDirty).toBe(false);
  });
  it('the canvas change a pane edit caused is not applied back to the file', async () => {
    const f = fixture();
    const { result, rerender, applyBody } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a', ['y', 'x'])"));
    await waitFor(() => expect(applyBody).toHaveBeenCalled());
    rerender({ draft: { fields: ['y', 'x'] }, dirty: true }); // the surface applied it
    await new Promise((r) => setTimeout(r, 40));
    expect(f.client.designApply).not.toHaveBeenCalled();
  });
});

describe('diagnostics (CD-AC7)', () => {
  it('a bad text shows markers and writes no draft', async () => {
    const f = fixture();
    const { result, applyBody } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a' !!"));
    await waitFor(() => expect(result.current.diagnostics).toHaveLength(1));
    expect(result.current.diagnostics[0]).toMatchObject({ message: 'syntax', line: 1 });
    expect(applyBody).not.toHaveBeenCalled();
    await act(async () => { await result.current.save(); });
    expect(f.writes).toEqual([]); // Save is refused while the text does not evaluate
  });
});

describe('dev events and the reload (CD-AC5, CD-AC8, F-CD4)', () => {
  it('a reload frame re-reads the source into an untouched pane', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['z'])"); // a save outside Studio
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'artifact-file-changed', timestamp: 1 })));
    await waitFor(() => expect(result.current.text).toBe("row('a', ['z'])"));
  });
  it('a ready frame (the server is back after a restart) re-reads the item', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['after-restart'])");
    act(() => f.listeners.forEach((l) => l({ kind: 'ready', timestamp: 5 })));
    await waitFor(() => expect(result.current.text).toBe("row('a', ['after-restart'])"));
  });
  it('a metadata-change frame for another item is ignored', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    const calls = (f.client.designSource as any).mock.calls.length;
    act(() => f.listeners.forEach((l) => l({ kind: 'metadata-change', type: 'changed', metadataType: 'page', name: 'other', timestamp: 1 })));
    await new Promise((r) => setTimeout(r, 20));
    expect((f.client.designSource as any).mock.calls.length).toBe(calls);
  });
  it('a metadata-change frame for this item re-reads it', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    f.setFile("row('a', ['q'])");
    act(() => f.listeners.forEach((l) => l({ kind: 'metadata-change', type: 'changed', metadataType: 'page', name: 'p', timestamp: 1 })));
    await waitFor(() => expect(result.current.text).toBe("row('a', ['q'])"));
  });
  it('a reload never overwrites unsaved pane text', async () => {
    const f = fixture();
    const { result } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    act(() => result.current.onTextChange("row('a', ['mine'])"));
    f.setFile("row('a', ['theirs'])");
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'r', timestamp: 1 })));
    await new Promise((r) => setTimeout(r, 40));
    expect(result.current.text).toBe("row('a', ['mine'])");
  });
  it('after the reload serves a body equal to the draft, the draft is discarded', async () => {
    const f = fixture();
    const { result, rerender, discardDraft, readServed } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.writes).toHaveLength(1));
    readServed.mockResolvedValue({ fields: ['y'] });
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'artifact-file-changed', timestamp: 2 })));
    await waitFor(() => expect(discardDraft).toHaveBeenCalledTimes(1));
  });
  it('a served body that still differs keeps the draft', async () => {
    const f = fixture();
    const { result, rerender, discardDraft, readServed } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    rerender({ draft: { fields: ['y'] }, dirty: true });
    await waitFor(() => expect(f.writes).toHaveLength(1));
    readServed.mockResolvedValue({ fields: ['x', 'y'] }); // the old body: the reload has not landed
    act(() => f.listeners.forEach((l) => l({ kind: 'reload', reason: 'r', timestamp: 2 })));
    await new Promise((r) => setTimeout(r, 40));
    expect(discardDraft).not.toHaveBeenCalled();
  });
  it('unsubscribes on unmount', async () => {
    const f = fixture();
    const { result, unmount } = setup(f);
    await waitFor(() => expect(result.current.held).toBe(true));
    expect(f.listeners).toHaveLength(1);
    unmount();
    expect(f.listeners).toHaveLength(0);
  });
});
