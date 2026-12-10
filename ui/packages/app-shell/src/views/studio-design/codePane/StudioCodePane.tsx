/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * StudioCodePane — the docked TypeScript pane beside the canvas (ADR-0157, F-CD3).
 *
 * Presentational: `useStudioCodePane` owns the loops. It reuses `SourcePageEditor`'s Monaco setup (a lazy
 * `@monaco-editor/react`, a plain textarea when Monaco is unavailable) in TypeScript mode, feeds the codec's
 * `.d.ts` typings to the language service (`addExtraLib`), and paints the codec's diagnostics as markers at the
 * TypeScript range.
 *
 * It is a docked column, never a sheet: the canvas stays visible and interactive beside it.
 */

import * as React from 'react';
import { Skeleton } from '@object-ui/components';
import { useMonacoFallback } from '../../metadata-admin/useMonacoFallback.js';
import { t, tFormat } from '../../metadata-admin/i18n.js';
import type { CodePaneNotice, CodePaneState } from './useStudioCodePane.js';

const LazyMonaco = React.lazy(async () => {
  const mod = await import('@monaco-editor/react');
  return { default: mod.Editor };
});

type MonacoNS = {
  languages: {
    typescript: {
      typescriptDefaults: {
        addExtraLib: (text: string, path: string) => { dispose: () => void };
        setCompilerOptions: (o: Record<string, unknown>) => void;
        setDiagnosticsOptions: (o: Record<string, unknown>) => void;
      };
      ScriptTarget: { ES2022: unknown };
      ModuleKind: { ESNext: unknown };
      ModuleResolutionKind: { NodeJs: unknown };
    };
  };
  editor: { setModelMarkers: (model: unknown, owner: string, markers: unknown[]) => void };
  MarkerSeverity: { Error: number; Warning: number; Info: number };
};

/** TS 2307: "Cannot find module" — the codec's typings declare helpers, not every import path of the file. */
const IGNORED_TS_CODES = [2307, 2792];

/** The words of a notice, with its `path:line` for a refusal. */
export function noticeText(notice: CodePaneNotice, locale: string): string {
  switch (notice.kind) {
    case 'refused':
      return notice.refusals
        .map((r) =>
          tFormat('engine.studio.codePane.noticeRefused', locale, { kind: r.kind, location: `${r.path}:${r.line}` }),
        )
        .join(' ');
    case 'stale':
      return t('engine.studio.codePane.noticeStale', locale);
    case 'pane-errors':
      return t('engine.studio.codePane.noticePaneErrors', locale);
    case 'unreadable':
      return t('engine.studio.codePane.noticeUnreadable', locale);
    default:
      return tFormat('engine.studio.codePane.noticeError', locale, { message: notice.message });
  }
}

export interface StudioCodePaneProps {
  pane: CodePaneState;
  locale: string;
  /** The source cannot be edited here (a read-only item): the text shows, the editor does not take input. */
  readOnly?: boolean;
  fallbackDelayMs?: number;
}

export function StudioCodePane({ pane, locale, readOnly, fallbackDelayMs }: StudioCodePaneProps): React.ReactElement {
  const [monacoStatus, containerRef] = useMonacoFallback(fallbackDelayMs);
  const editorRef = React.useRef<any>(null);
  const monacoRef = React.useRef<MonacoNS | null>(null);
  const libs = React.useRef<Array<{ dispose: () => void }>>([]);

  const [theme, setTheme] = React.useState<'vs-dark' | 'light'>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'vs-dark' : 'light',
  );
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const obs = new MutationObserver(() => setTheme(root.classList.contains('dark') ? 'vs-dark' : 'light'));
    obs.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // The codec's declared `.d.ts` files, so a helper call shows its signature and a misspelt one is underlined.
  const applyTypings = React.useCallback(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    const ts = monaco.languages.typescript;
    ts.typescriptDefaults.setCompilerOptions({
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.NodeJs,
      allowNonTsExtensions: true,
      strict: true,
      noEmit: true,
    });
    ts.typescriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: IGNORED_TS_CODES });
    for (const l of libs.current) l.dispose();
    libs.current = Object.entries(pane.typings).map(([path, text]) => ts.typescriptDefaults.addExtraLib(text, path));
  }, [pane.typings]);

  const applyMarkers = React.useCallback(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel?.();
    if (!monaco || !model) return;
    const markers = pane.diagnostics.map((d) => {
      const start = model.getPositionAt(d.start);
      const end = model.getPositionAt(Math.max(d.end, d.start + 1));
      return {
        severity: d.category === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
        message: d.message,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
        source: 'design-codec',
      };
    });
    monaco.editor.setModelMarkers(model, 'design-codec', markers);
  }, [pane.diagnostics]);

  React.useEffect(applyTypings, [applyTypings]);
  React.useEffect(applyMarkers, [applyMarkers, pane.text]);
  React.useEffect(() => () => { for (const l of libs.current) l.dispose(); }, []);

  const onMount = (editor: any, monaco: MonacoNS) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    applyTypings();
    setTimeout(applyMarkers, 0);
  };

  return (
    <aside
      data-testid="studio-code-pane"
      aria-label={t('engine.studio.codePane.ariaLabel', locale)}
      className="flex w-[420px] min-w-[320px] max-w-[40%] shrink-0 flex-col border-l bg-background"
    >
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs">
        <span className="font-medium">{t('engine.studio.codePane.title', locale)}</span>
        <span data-testid="studio-code-pane-path" className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={pane.path}>
          {pane.path}
        </span>
        {pane.paneDirty && (
          <span data-testid="studio-code-pane-unsaved" className="text-muted-foreground">
            {t('engine.studio.codePane.unsaved', locale)}
          </span>
        )}
        {pane.saving && <span className="text-muted-foreground">{t('engine.studio.codePane.writing', locale)}</span>}
        <button
          type="button"
          data-testid="studio-code-pane-save"
          onClick={() => void pane.save()}
          disabled={readOnly || !pane.paneDirty || pane.evaluating || pane.diagnostics.length > 0 || pane.saving}
          className="inline-flex h-7 items-center rounded-md border px-2.5 text-xs hover:bg-muted disabled:opacity-50"
        >
          {t('engine.studio.codePane.save', locale)}
        </button>
      </div>
      <p className="border-b px-3 py-1.5 text-[11px] text-muted-foreground">{t('engine.studio.codePane.hint', locale)}</p>
      {pane.notice && (
        <div
          role="alert"
          data-testid="studio-code-pane-notice"
          className="flex items-start gap-2 border-b bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <span className="min-w-0 flex-1">{noticeText(pane.notice, locale)}</span>
          {pane.notice.kind === 'stale' && (
            <button type="button" data-testid="studio-code-pane-reload" onClick={() => void pane.reload()} className="shrink-0 underline">
              {t('engine.studio.codePane.reload', locale)}
            </button>
          )}
          <button type="button" onClick={pane.dismissNotice} className="shrink-0 underline">
            {t('engine.studio.codePane.dismiss', locale)}
          </button>
        </div>
      )}
      <div ref={containerRef} data-testid="studio-code-pane-editor" className="min-h-0 flex-1 overflow-hidden">
        {monacoStatus === 'unavailable' ? (
          <textarea
            value={pane.text}
            onChange={(e) => pane.onTextChange(e.target.value)}
            readOnly={readOnly}
            spellCheck={false}
            aria-label={t('engine.studio.codePane.ariaLabel', locale)}
            data-testid="studio-code-pane-textarea"
            className="h-full w-full resize-none bg-background p-3 font-mono text-xs leading-relaxed outline-none"
          />
        ) : monacoStatus === 'loading' ? (
          <Skeleton className="h-full w-full" />
        ) : (
          <React.Suspense fallback={<Skeleton className="h-full w-full" />}>
            <LazyMonaco
              value={pane.text}
              language="typescript"
              path={pane.path}
              theme={theme}
              onChange={(v: string | undefined) => pane.onTextChange(v ?? '')}
              onMount={onMount as any}
              options={{ readOnly, minimap: { enabled: false }, fontSize: 12, scrollBeyondLastLine: false, automaticLayout: true, wordWrap: 'on' }}
            />
          </React.Suspense>
        )}
      </div>
      {pane.diagnostics.length > 0 && (
        <ul data-testid="studio-code-pane-diagnostics" className="max-h-24 overflow-auto border-t px-3 py-1.5 font-mono text-[11px] text-destructive">
          {pane.diagnostics.map((d, i) => (
            <li key={i}>
              {d.line}:{d.column} {d.message}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
