// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IDesignCodec — Package-Declared Design Codec Contract (ADR-0157)
 *
 * A package that authors its metadata in TypeScript (a literal `defineView`,
 * or a page built from a helper vocabulary) can register a codec at load. In
 * DEVELOPMENT, Studio's designer calls it, through the dev-only
 * `/api/v1/dev/design-source/*` doors, to show the source file beside the
 * canvas and to write a canvas edit back to that file as a text splice.
 *
 * Registered as `registry.register(codec)` on the `design-codec` service
 * (`ctx.getService('design-codec')`), which `@objectstack/metadata` registers in
 * `init()`. A package should register only under `NODE_ENV=development`: in
 * production there are no doors and the native `.custom` overlay is the sink.
 *
 * The platform never interprets `anchors`, `applied` or a refusal `kind`: they
 * are opaque strings the codec and the designer pass between them for display.
 * No package-specific name belongs in this file.
 */

/** Kernel service name of the registry (`IDesignCodecRegistry`). */
export const DESIGN_CODEC_SERVICE = 'design-codec' as const;

type MaybePromise<T> = T | Promise<T>;

/** Ambient declaration text (`.d.ts`, not source) the code pane hands to the editor so a helper call shows its signature. */
export interface DesignCodecTypings {
  /** Virtual path → file text, e.g. `{ 'file:///kit.d.ts': 'export declare function section(…): …' }`. */
  files: Record<string, string>;
}

/** A named site in the source the codec can address (a tab, a block, a section, a field…). Opaque to the platform. */
export interface DesignCodecAnchor {
  /** The codec's own key for the site. */
  id: string;
  /** The codec's own label for the site's kind. */
  kind: string;
  /** 1-based line of the site in `DesignCodecLocation.text`. */
  line: number;
}

/** The source file that declares one item. */
export interface DesignCodecLocation {
  /** Project-relative path, shown in the pane and in refusals. */
  path: string;
  /** The file's current text. */
  text: string;
  anchors: DesignCodecAnchor[];
}

/** One TypeScript diagnostic with its range, painted as an editor marker. */
export interface DesignCodecDiagnostic {
  message: string;
  /** 0-based character offsets into the evaluated text. */
  start: number;
  end: number;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  code?: number;
  category?: 'error' | 'warning' | 'suggestion' | 'message';
  file?: string;
}

/** `evaluate` answers the item body the text would produce, or why it cannot. */
export type DesignCodecEvaluateResult =
  | { body: unknown }
  | { diagnostics: DesignCodecDiagnostic[] };

/** One edit the codec declined to splice. */
export interface DesignCodecRefusal {
  /** The codec's own refusal kind, e.g. `computed`. Opaque. */
  kind: string;
  reason: string;
  path: string;
  /** 1-based. */
  line: number;
}

/** `applyPatch` answers the text after the edit; a refused edit is named and left out of `text`. */
export interface DesignCodecPatchResult {
  /** The text after every edit that applied; equal to the input text when nothing applied. */
  text: string;
  /** A short description of each edit that applied. */
  applied: string[];
  refused: DesignCodecRefusal[];
}

export interface DesignCodecWriteResult {
  path: string;
}

/**
 * A codec for the items one package holds. `packageId` is the package that
 * *holds* the item (the same id the metadata plane attributes it to), and
 * `metadataTypes` the types it serves (`page`, `view`, …).
 */
export interface IDesignCodec {
  readonly packageId: string;
  readonly metadataTypes: readonly string[];
  typings(): MaybePromise<DesignCodecTypings>;
  /** The file declaring the item, or `null` when this codec does not hold it. */
  locate(type: string, name: string): MaybePromise<DesignCodecLocation | null>;
  /** Evaluate `text` as the item's module and return the body, or diagnostics. Never writes. */
  evaluate(type: string, name: string, text: string): MaybePromise<DesignCodecEvaluateResult>;
  /**
   * Apply the difference `before → after` to the item's source. Never writes.
   * `before` and `after` may be partial bodies (a form view is passed as `{ form: { sections } }`): diff only the
   * keys you understand. Refusal is all-or-nothing for the caller: when `refused` is non-empty the designer
   * writes nothing, so return `text` unchanged.
   */
  applyPatch(type: string, name: string, before: unknown, after: unknown): MaybePromise<DesignCodecPatchResult>;
  /**
   * Write `text` as the item's source file. Write ONLY the file `locate(type, name)` returns for the same
   * item, and reject a `name` you did not resolve yourself (never build a path from it unchecked). The doors
   * call `locate` first and refuse a write whose base text is stale.
   */
  write(type: string, name: string, text: string): MaybePromise<DesignCodecWriteResult>;
}

/** The `design-codec` kernel service: where codecs register and where the doors look them up. */
export interface IDesignCodecRegistry {
  /** Register a codec. Returns an unregister function. A second codec for the same `(packageId, type)` is refused. */
  register(codec: IDesignCodec): () => void;
  /** The codec serving `type` for items held by `packageId`, if any. */
  resolve(packageId: string, type: string): IDesignCodec | undefined;
  /** The codec registered for `packageId` (any type), if any. Used by `typings`. */
  forPackage(packageId: string): IDesignCodec | undefined;
  list(): readonly IDesignCodec[];
}
