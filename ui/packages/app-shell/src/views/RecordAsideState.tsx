/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D6 — the console's half of a `profile-rail` page's toggleable
 * aside: the reader's open tab kept per object in the workspace preference
 * store (the same store as the record page's right-column switch), handed to
 * the page through `PageAsideStateContext`; and the rule that a page with an
 * aside draws the aside's toggles as its only panel switches.
 */
import * as React from 'react';
import { PageAsideStateContext } from '@object-ui/components';
import {
  NO_ASIDE_CHOICE,
  RECORD_ASIDE_PREFERENCE,
  objectPreferenceScope,
  useWorkspacePreference,
} from '../utils/workspacePreference.js';

/** Does this authored page place an `aside` on a `profile-rail` template? (ADR-0168 D6) */
export function pageHasAsidePanel(page: unknown): boolean {
  const p = page as { template?: unknown; regions?: Array<{ name?: unknown; components?: unknown[] }> } | null | undefined;
  if (!p || p.template !== 'profile-rail' || !Array.isArray(p.regions)) return false;
  return p.regions.some(
    (r) => typeof r?.name === 'string' && r.name.toLowerCase() === 'aside' && Array.isArray(r.components) && r.components.length > 0,
  );
}

export const RecordAsideStateProvider: React.FC<{ objectName: string; children: React.ReactNode }> = ({ objectName, children }) => {
  const [stored, setStored] = useWorkspacePreference(RECORD_ASIDE_PREFERENCE, objectPreferenceScope(objectName), NO_ASIDE_CHOICE);
  const value = React.useMemo(
    () => ({
      choice: stored === NO_ASIDE_CHOICE ? undefined : stored.open,
      onChange: (next: string | null) => setStored({ open: next }),
    }),
    [stored, setStored],
  );
  return <PageAsideStateContext.Provider value={value}>{children}</PageAsideStateContext.Provider>;
};
