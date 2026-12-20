/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The faces of the inline-edit session's Save and Cancel (ADR-0170 D3).
 *
 * The save itself lives in one hook (`useInlineEditSave`, in the detail
 * package) and is mounted once, by the sticky bar. An `'open'` page also draws
 * Save and Cancel in the `page:header` action row, which sits in another
 * package and cannot import that hook. This module is the seam between them,
 * owned by the session provider:
 *
 *   - the bar PUBLISHES the save face (the two commands, the saving and blocked
 *     state, the refusal lines) so the header can draw buttons that run the very
 *     same save;
 *   - the header REPORTS that it is mounted and whether its Save is on screen
 *     (ADR-0170 Q3), so the bar knows whether it must draw too.
 *
 * Two small external stores, one per direction, so a publish never re-renders
 * the publisher and a visibility report never re-publishes.
 */
import * as React from 'react';

/** One line of a refused save: a field's reason, or a record-level sentence (no `field`). */
export interface InlineEditRefusalLine {
  field?: string;
  /** The field's user-facing name, when the line names one. */
  label?: string;
  message: string;
}

/** What the header needs to draw the session's Save and Cancel and the refusal under it. */
export interface InlineEditSaveFace {
  /** Run the session's save (the same call the sticky bar's Save makes). */
  save: () => void;
  /** Discard the draft (the same call the sticky bar's Cancel makes). */
  cancel: () => void;
  saving: boolean;
  /** Save cannot run now: a lock or a revoked grant. Cancel still works. */
  saveBlocked: boolean;
  /** Why Save is disabled, when it is. */
  saveBlockedReason?: string;
  /** The last refusal's summary text, or `null` when there is none. */
  error: string | null;
  /** The last refusal as lines, for the alert under the header. */
  refusal: InlineEditRefusalLine[];
}

export interface InlineEditHeaderState {
  /** A `page:header` action row is mounted and draws the header face. */
  mounted: boolean;
  /** The header's Save and Cancel are at least partly in view (always true where nothing can observe). */
  saveVisible: boolean;
}

type FaceData = Omit<InlineEditSaveFace, 'save' | 'cancel'>;

class InlineEditFaceStore {
  private face: InlineEditSaveFace | null = null;
  private faceData: FaceData | null = null;
  private handlers: { save: () => void; cancel: () => void } = { save: () => {}, cancel: () => {} };
  private faceListeners = new Set<() => void>();
  private header: InlineEditHeaderState = { mounted: false, saveVisible: true };
  private mounts = 0;
  private headerListeners = new Set<() => void>();

  // Stable commands: the header never re-renders because the bar's callbacks changed.
  private stableSave = () => this.handlers.save();
  private stableCancel = () => this.handlers.cancel();

  getFace = () => this.face;
  subscribeFace = (fn: () => void) => {
    this.faceListeners.add(fn);
    return () => {
      this.faceListeners.delete(fn);
    };
  };

  publish(data: FaceData, handlers: { save: () => void; cancel: () => void }) {
    this.handlers = handlers;
    const prev = this.faceData;
    if (
      prev &&
      prev.saving === data.saving &&
      prev.saveBlocked === data.saveBlocked &&
      prev.saveBlockedReason === data.saveBlockedReason &&
      prev.error === data.error &&
      JSON.stringify(prev.refusal) === JSON.stringify(data.refusal)
    ) {
      return;
    }
    this.faceData = data;
    this.face = { ...data, save: this.stableSave, cancel: this.stableCancel };
    this.faceListeners.forEach((fn) => fn());
  }

  clearFace() {
    if (!this.face) return;
    this.face = null;
    this.faceData = null;
    this.faceListeners.forEach((fn) => fn());
  }

  getHeader = () => this.header;
  subscribeHeader = (fn: () => void) => {
    this.headerListeners.add(fn);
    return () => {
      this.headerListeners.delete(fn);
    };
  };

  private setHeader(next: InlineEditHeaderState) {
    if (next.mounted === this.header.mounted && next.saveVisible === this.header.saveVisible) return;
    this.header = next;
    this.headerListeners.forEach((fn) => fn());
  }

  mountHeader() {
    this.mounts += 1;
    this.setHeader({ ...this.header, mounted: true });
    return () => {
      this.mounts -= 1;
      if (this.mounts <= 0) {
        this.mounts = 0;
        this.setHeader({ mounted: false, saveVisible: true });
      }
    };
  }

  reportSaveVisible(visible: boolean) {
    this.setHeader({ ...this.header, saveVisible: visible });
  }
}

const InlineEditFaceContext = React.createContext<InlineEditFaceStore | null>(null);

/** The session provider's store; created once per provider. Internal to the provider. */
export function useCreateInlineEditFaceStore(): InlineEditFaceStore {
  const [store] = React.useState(() => new InlineEditFaceStore());
  return store;
}

export const InlineEditFaceStoreProvider = InlineEditFaceContext.Provider;

const NO_SUBSCRIBE = () => () => {};
const NO_FACE = () => null;
const NO_HEADER: InlineEditHeaderState = { mounted: false, saveVisible: true };
const noHeader = () => NO_HEADER;

/**
 * The sticky bar publishes the session's save face here, on every render, and
 * withdraws it when it unmounts. A no-op outside an `<InlineEditProvider>`.
 */
export function usePublishInlineEditFace(
  data: FaceData | null,
  handlers: { save: () => void; cancel: () => void },
): void {
  const store = React.useContext(InlineEditFaceContext);
  React.useEffect(() => {
    if (!store) return;
    if (data) store.publish(data, handlers);
    else store.clearFace();
  });
  React.useEffect(() => () => store?.clearFace(), [store]);
}

/** The save face the bar published, or `null` (no provider, or no bar mounted). */
export function useInlineEditFace(): InlineEditSaveFace | null {
  const store = React.useContext(InlineEditFaceContext);
  return React.useSyncExternalStore(
    store ? store.subscribeFace : NO_SUBSCRIBE,
    store ? store.getFace : NO_FACE,
    NO_FACE,
  );
}

/** Whether a `page:header` face is mounted and whether its Save is in view (ADR-0170 Q3). */
export function useInlineEditHeaderState(): InlineEditHeaderState {
  const store = React.useContext(InlineEditFaceContext);
  return React.useSyncExternalStore(
    store ? store.subscribeHeader : NO_SUBSCRIBE,
    store ? store.getHeader : noHeader,
    noHeader,
  );
}

/**
 * The header calls this while it draws the session's Save and Cancel: it marks
 * the header face as present (so the sticky bar stands down) and returns the
 * reporter for "my Save is in view / out of view".
 */
export function useInlineEditHeaderReporter(enabled: boolean): (visible: boolean) => void {
  const store = React.useContext(InlineEditFaceContext);
  React.useEffect(() => {
    if (!store || !enabled) return;
    return store.mountHeader();
  }, [store, enabled]);
  return React.useCallback((visible: boolean) => store?.reportSaveVisible(visible), [store]);
}
