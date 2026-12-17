/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';

/**
 * The reader's choice for a `profile-rail` page's `aside` (ADR-0168 D6): the
 * open tab's key, `null` for "closed", `undefined` for "the reader never
 * chose" (then `asideDefaultOpen` decides).
 */
export interface PageAsideState {
  choice: string | null | undefined;
  onChange: (next: string | null) => void;
}

/**
 * Host slot that keeps the aside's open tab. The console provides it from its
 * per-object workspace preference store; with no provider the page keeps the
 * choice in its own state for the life of the page. Never metadata: no page
 * key says it (ADR-0168 D6).
 */
export const PageAsideStateContext = React.createContext<PageAsideState | null>(null);
