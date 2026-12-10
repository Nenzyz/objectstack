/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';

/**
 * ADR-0157 / operator decision D1: while an item is codec-held and carries an unpublished edit, the surface's
 * Publish is disabled for it: the file is the sink, and a published overlay would silently shadow the source.
 * The designer that holds the item reports through this; the surface that owns Publish reads the union.
 */
export type RegisterCodeHeld = (key: string, held: boolean) => void;

export const StudioCodeHeldContext = React.createContext<RegisterCodeHeld | null>(null);

/** Report `held` for `key` while mounted; clears on change and on unmount. */
export function useReportCodeHeld(key: string, held: boolean): void {
  const register = React.useContext(StudioCodeHeldContext);
  React.useEffect(() => {
    if (!register || !key) return;
    register(key, held);
    return () => register(key, false);
  }, [register, key, held]);
}
