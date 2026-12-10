/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * useStudioCodePane — the controller behind the docked TypeScript pane (ADR-0157, F-CD3 / F-CD4).
 *
 * It is the loop between three things: the canvas's draft buffer, the package's source file (through the
 * dev-only design-source doors), and the pane's text.
 *
 *   canvas edit → `apply` (the codec splices the file text) → `write` → the pane shows the file text.
 *                 A refused edit writes nothing, shows a notice (kind, path:line) and stays an unpublished draft.
 *   pane edit   → `evaluate` → the canvas draft (`applyBody`); diagnostics paint markers and write nothing.
 *                 Save → `write`.
 *   dev event   → re-read the source; once the served item equals the draft, discard the draft.
 *
 * The pane exists only when the `source` door answers (`held`). An item without a codec, a non-admin, and a
 * production server all read as "no source", and the designer behaves as it did before.
 *
 * Generic on purpose: nothing here knows a package's helper vocabulary. The caller supplies the buffer
 * (`draft`, `dirty`, `applyBody`) so the same controller serves a page leaf, a view leaf and the Form tab's
 * form-view buffer.
 */

import * as React from 'react';
import type {
  MetadataDesignDiagnostic,
  MetadataDesignEvaluation,
  MetadataDesignPatch,
  MetadataDesignRefusal,
  MetadataDesignSource,
  MetadataDevEvent,
} from '@object-ui/data-objectstack';

/** The slice of `MetadataClient` the pane uses; a fixture implements it in tests. */
export interface CodePaneClient {
  designSource(type: string, name: string): Promise<MetadataDesignSource | null>;
  designTypings(packageId: string): Promise<Record<string, string>>;
  designEvaluate(type: string, name: string, text: string): Promise<MetadataDesignEvaluation>;
  designApply(type: string, name: string, before: unknown, after: unknown, baseText: string): Promise<MetadataDesignPatch>;
  designWrite(type: string, name: string, text: string, baseText: string): Promise<{ path: string }>;
  subscribeDevEvents(listener: (event: MetadataDevEvent) => void): () => void;
}

export type CodePaneNotice =
  /** The codec declined an edit: nothing was written. */
  | { kind: 'refused'; refusals: MetadataDesignRefusal[] }
  /** The file changed since the pane read it (an edit outside Studio): nothing was written. */
  | { kind: 'stale' }
  /** The pane's text does not evaluate, so a canvas edit cannot be spliced next to it. */
  | { kind: 'pane-errors' }
  /** The file the pane shows could not be read as an item, so no edit can be spliced into it. */
  | { kind: 'unreadable' }
  | { kind: 'error'; message: string };

export interface UseStudioCodePaneArgs {
  client: CodePaneClient | null;
  type: string | null;
  name: string | null;
  /** False for an item type the codec never serves (`page` and `view` today): no request is made. */
  enabled: boolean;
  /** The canvas's buffer body. */
  draft: unknown;
  /** The canvas buffer holds an edit not yet reflected in the file. */
  dirty: boolean;
  /** Pane → canvas: replace the buffer with the body the pane's text produced, and mark it edited. */
  applyBody: (body: unknown) => void;
  /** The item as the server now serves it (not its draft). */
  readServed: () => Promise<unknown>;
  /** Discard the item's pending draft. */
  discardDraft: () => Promise<void>;
  debounceMs?: { canvas?: number; pane?: number };
}

export interface CodePaneState {
  /** The `source` door answered: show the pane, and block Publish for the item (D1). */
  held: boolean;
  path: string;
  packageId: string;
  text: string;
  /** The pane holds text not yet written to the file. */
  paneDirty: boolean;
  /** The pane's text has been typed and its evaluation has not settled: Save waits for it. */
  evaluating: boolean;
  saving: boolean;
  diagnostics: MetadataDesignDiagnostic[];
  notice: CodePaneNotice | null;
  typings: Record<string, string>;
  onTextChange: (text: string) => void;
  save: () => Promise<void>;
  /** Take the file's text, dropping unsaved pane text (the answer to a `stale` notice). */
  reload: () => Promise<void>;
  dismissNotice: () => void;
}

const isBody = (b: unknown): boolean => b !== null && b !== undefined;

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
      : x,
  );

/** A body without the platform's stamps (`_…`) and without `undefined` keys, so two bodies compare on what they say. */
function unstamped(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unstamped);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([k, x]) => !k.startsWith('_') && x !== undefined)
        .map(([k, x]) => [k, unstamped(x)]),
    );
  }
  return v;
}

/**
 * Is the served body EXACTLY the draft? Two-way: a key only the served item has (a property the draft removed
 * and the server still serves) is a difference, so the draft is kept until the reload really landed. Platform
 * stamps (`_…`) and `undefined` keys are not compared.
 */
export function bodiesAgree(draft: unknown, served: unknown): boolean {
  return stable(unstamped(draft)) === stable(unstamped(served));
}

export function useStudioCodePane(args: UseStudioCodePaneArgs): CodePaneState {
  const { client, type, name, enabled, draft, dirty } = args;
  const canvasMs = args.debounceMs?.canvas ?? 600;
  const paneMs = args.debounceMs?.pane ?? 350;

  const [held, setHeld] = React.useState(false);
  const [path, setPath] = React.useState('');
  const [packageId, setPackageId] = React.useState('');
  const [text, setText] = React.useState('');
  const [paneDirty, setPaneDirty] = React.useState(false);
  const [evaluating, setEvaluating] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [diagnostics, setDiagnostics] = React.useState<MetadataDesignDiagnostic[]>([]);
  const [notice, setNotice] = React.useState<CodePaneNotice | null>(null);
  const [typings, setTypings] = React.useState<Record<string, string>>({});

  // Everything the async loops read is held in refs, so a late answer reads the present, not the render it began in.
  const live = React.useRef({ ...args, text, paneDirty, diagnostics });
  live.current = { ...args, text, paneDirty, diagnostics };
  /** The body the file (or the pane text, once it evaluates) produces: the `before` of a canvas edit. */
  const paneBody = React.useRef<unknown>(null);
  /**
   * The body the CANVAS buffer was built from: the `before` of a canvas edit. It is not the file's body: after an
   * outside edit the file moves on while the buffer has not, and diffing file → buffer would revert that edit.
   * Diffing canvas-origin → buffer applies only what the author changed, onto the file as it is now.
   */
  const canvasBase = React.useRef<unknown>(null);
  /** The file was adopted with text other than the one the canvas was built on: rebase the canvas after the next apply. */
  const outsideEdit = React.useRef(false);
  /** The canvas buffer's signature as the file last agreed with it. */
  const knownSig = React.useRef('');
  /** A write happened since the last discard check: the draft may be discarded once the served item agrees. */
  const pendingDiscard = React.useRef(false);
  const paneSeq = React.useRef(0);
  /** The source text the pane last read or wrote: the base every write is checked against (a stale base is refused). */
  const baseText = React.useRef('');
  /** Bumped by every read start and every successful write: an answer from before the latest is dropped. */
  const readSeq = React.useRef(0);
  const writeSeq = React.useRef(0);
  const evalTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const evalPending = React.useRef(false);
  /** A canvas apply is in flight; a newer edit waits for it, then runs from the file it wrote. */
  const applying = React.useRef(false);
  const rerun = React.useRef(false);

  const key = enabled && client && type && name ? `${type}/${name}` : '';

  const evaluate = React.useCallback(
    async (t: string): Promise<MetadataDesignEvaluation | null> => {
      const { client: c, type: ty, name: nm } = live.current;
      if (!c || !ty || !nm) return null;
      try {
        return await c.designEvaluate(ty, nm, t);
      } catch (e) {
        setNotice({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
        return null;
      }
    },
    [],
  );

  /**
   * Read the source into the pane. `keepPane`: unsaved pane text stays as it is (and so does the base, so a Save
   * over a file that changed meanwhile is a conflict, not an overwrite). An answer older than the latest read or
   * the latest write is dropped.
   */
  const read = React.useCallback(
    async (keepPane: boolean): Promise<boolean> => {
      const { client: c, type: ty, name: nm } = live.current;
      if (!c || !ty || !nm) return false;
      const tok = ++readSeq.current;
      const wrote = writeSeq.current;
      let src: MetadataDesignSource | null;
      try {
        // A client with no design-source methods (a host double, an older client) is a client with no source.
        src = await c.designSource(ty, nm);
      } catch {
        return false;
      }
      if (!src) return false;
      const fresh = () => tok === readSeq.current && wrote === writeSeq.current;
      if (!fresh()) return true;
      const adopt = !(keepPane && live.current.paneDirty);
      let body: unknown = null;
      if (adopt) {
        const ev = await evaluate(src.text);
        if (!fresh()) return true;
        body = ev && ev.ok ? ev.body : null;
      }
      if (adopt) {
        if (baseText.current !== '' && baseText.current !== src.text) outsideEdit.current = true;
        paneBody.current = body;
      }
      setHeld(true);
      setPath(src.path);
      setPackageId(src.packageId);
      if (adopt) {
        baseText.current = src.text;
        setText(src.text);
        live.current.text = src.text;
        setPaneDirty(false);
        setDiagnostics([]);
      }
      return true;
    },
    [evaluate],
  );

  // Open / switch the item.
  React.useEffect(() => {
    setHeld(false);
    setText('');
    setPath('');
    setPackageId('');
    setPaneDirty(false);
    setDiagnostics([]);
    setNotice(null);
    setTypings({});
    paneBody.current = null;
    canvasBase.current = null;
    outsideEdit.current = false;
    baseText.current = '';
    pendingDiscard.current = false;
    if (!key) return;
    let cancelled = false;
    void (async () => {
      const ok = await read(false);
      if (cancelled || !ok) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [key, read]);

  // Typings for the holder package, once it is known.
  React.useEffect(() => {
    if (!held || !packageId || !client) return;
    let cancelled = false;
    void client.designTypings(packageId).then((files) => {
      if (!cancelled) setTypings(files);
    });
    return () => {
      cancelled = true;
    };
  }, [held, packageId, client]);

  const fail = React.useCallback((e: unknown) => {
    if ((e as { code?: string } | null)?.code === 'STALE_SOURCE') setNotice({ kind: 'stale' });
    else setNotice({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  }, []);

  const writeText = React.useCallback(async (t: string): Promise<boolean> => {
    const { client: c, type: ty, name: nm } = live.current;
    if (!c || !ty || !nm) return false;
    setSaving(true);
    try {
      await c.designWrite(ty, nm, t, baseText.current);
      baseText.current = t;
      writeSeq.current += 1;
      pendingDiscard.current = true;
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setSaving(false);
    }
  }, [fail]);

  /** Evaluate `next` and publish the result, unless a newer text has been typed since. */
  const settle = React.useCallback(
    async (next: string, seq: number): Promise<MetadataDesignEvaluation | null> => {
      const ev = await evaluate(next);
      if (!ev || seq !== paneSeq.current) return ev;
      if (ev.ok) {
        setDiagnostics([]);
        live.current.diagnostics = [];
        paneBody.current = ev.body;
        canvasBase.current = ev.body;
        knownSig.current = stable(ev.body);
        setNotice(null);
        live.current.applyBody(ev.body);
      } else {
        setDiagnostics(ev.diagnostics);
        live.current.diagnostics = ev.diagnostics;
      }
      evalPending.current = false;
      setEvaluating(false);
      return ev;
    },
    [evaluate],
  );

  /** The pane text is evaluated and error-free (evaluating it now if it has not settled). */
  const paneSettled = React.useCallback(async (): Promise<boolean> => {
    if (evalPending.current) {
      if (evalTimer.current) clearTimeout(evalTimer.current);
      const ev = await settle(live.current.text, paneSeq.current);
      return !!ev && ev.ok;
    }
    return live.current.diagnostics.length === 0;
  }, [settle]);

  // Canvas edit → apply → write. One run at a time: an edit that arrives mid-run waits and then runs from the file
  // the first run wrote (its `before` is the body that file now evaluates to).
  React.useEffect(() => {
    if (!held) return;
    const sig = stable(draft);
    if (!dirty) {
      knownSig.current = sig;
      // A pristine buffer reflects the item as the server served it: the file's body is what it was built from.
      if (paneBody.current !== null) canvasBase.current = paneBody.current;
      return;
    }
    if (sig === knownSig.current) return;
    const timer = setTimeout(() => {
      if (applying.current) {
        rerun.current = true;
        return;
      }
      applying.current = true;
      void (async () => {
        const { client: c, type: ty, name: nm } = live.current;
        try {
          if (!c || !ty || !nm) return;
          if (live.current.paneDirty) {
            // A pane edit the canvas already shows, not yet in the file: the codec splices the file, so write it first.
            if (!(await paneSettled())) {
              setNotice({ kind: 'pane-errors' });
              return;
            }
            if (!(await writeText(live.current.text))) return;
            setPaneDirty(false);
            live.current.paneDirty = false;
          }
          if (paneBody.current === null) {
            setNotice({ kind: 'unreadable' });
            return;
          }
          const res = await c.designApply(ty, nm, canvasBase.current ?? paneBody.current, live.current.draft, baseText.current);
          if (res.refused.length > 0) {
            setNotice({ kind: 'refused', refusals: res.refused });
            return;
          }
          if (res.text !== live.current.text) {
            if (!(await writeText(res.text))) return;
            setText(res.text);
            live.current.text = res.text;
            const ev = await evaluate(res.text);
            paneBody.current = ev && ev.ok ? ev.body : live.current.draft;
          }
          // The canvas now agrees with the file. After an outside edit the file holds more than the buffer does:
          // show the merged body on the canvas, so the next edit starts from it.
          canvasBase.current = paneBody.current;
          if (outsideEdit.current && isBody(paneBody.current)) {
            outsideEdit.current = false;
            knownSig.current = stable(paneBody.current);
            live.current.applyBody(paneBody.current);
          } else {
            knownSig.current = sig;
          }
          setNotice(null);
        } catch (e) {
          fail(e);
        } finally {
          applying.current = false;
          if (rerun.current) {
            rerun.current = false;
            setRetry((n) => n + 1);
          }
        }
      })();
    }, canvasMs);
    return () => clearTimeout(timer);
  }, [held, draft, dirty, canvasMs, evaluate, writeText, paneSettled, fail, retry]);

  const onTextChange = React.useCallback(
    (next: string) => {
      setText(next);
      live.current.text = next;
      setPaneDirty(true);
      live.current.paneDirty = true;
      const seq = ++paneSeq.current;
      evalPending.current = true;
      setEvaluating(true);
      if (evalTimer.current) clearTimeout(evalTimer.current);
      evalTimer.current = setTimeout(() => void settle(next, seq), paneMs);
    },
    [settle, paneMs],
  );

  const save = React.useCallback(async () => {
    if (!live.current.paneDirty) return;
    if (!(await paneSettled())) return;
    if (await writeText(live.current.text)) {
      setPaneDirty(false);
      live.current.paneDirty = false;
      setNotice(null);
    }
  }, [writeText, paneSettled]);

  const reload = React.useCallback(async () => {
    setNotice(null);
    await read(false);
    // A canvas edit the conflict refused is applied now, onto the file just read.
    setRetry((n) => n + 1);
  }, [read]);

  // The dev event stream: re-read the item after a reload or a restart, and discard the draft once the served item agrees.
  React.useEffect(() => {
    if (!held || !client) return;
    return client.subscribeDevEvents((e) => {
      const { type: ty, name: nm } = live.current;
      if (e.kind === 'metadata-change' && !(e.metadataType === ty && e.name === nm)) return;
      void (async () => {
        await read(true);
        if (!pendingDiscard.current) return;
        try {
          const served = await live.current.readServed();
          if (bodiesAgree(live.current.draft, served)) {
            pendingDiscard.current = false;
            await live.current.discardDraft();
          }
        } catch {
          /* the next event retries */
        }
      })();
    });
  }, [held, client, read]);

  return {
    held,
    path,
    packageId,
    text,
    paneDirty,
    evaluating,
    saving,
    diagnostics,
    notice,
    typings,
    onTextChange,
    save,
    reload,
    dismissNotice: () => setNotice(null),
  };
}
