/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';

/**
 * ADR-0157 / operator decision D1: a codec-held item's drafts are never published: the file is the sink, and a
 * published overlay would silently shadow the source. The surface that owns Publish blocks it while such an item
 * has a pending draft. Held-ness is a fact about the item, so it is NOT cleared when the designer unmounts;
 * the designer reports what it learned, and the surface keeps it.
 */
export type RegisterCodeHeld = (key: string, held: boolean) => void;

export const StudioCodeHeldContext = React.createContext<RegisterCodeHeld | null>(null);

/** Report whether the item `key` (`type:name`) is codec-held. Never un-reports on unmount. */
export function useReportCodeHeld(key: string, held: boolean): void {
  const register = React.useContext(StudioCodeHeldContext);
  React.useEffect(() => {
    if (!register || !key) return;
    register(key, held);
  }, [register, key, held]);
}

/** The key a held item is reported and looked up under: `type` and `name`, never a cache key (a view cache key has its own helper). */
export const heldItemKey = (type: string, name: string): string => [type, name].join(':');
