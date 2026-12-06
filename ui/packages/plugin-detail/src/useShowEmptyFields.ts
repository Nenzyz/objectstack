// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { useRecordPagePreferences } from '@object-ui/react';

/**
 * The reader's "show empty fields" choice (objectstack#25883): one per object,
 * kept in the record-page preference store when a host provides one, otherwise
 * local state forgotten on unmount. Shared by each `DetailSection` and the
 * `emptyFields: 'header-toggle'` control so they cannot disagree.
 */
export function useShowEmptyFields(objectName?: string): { shown: boolean; toggle: () => void } {
  const preferences = useRecordPagePreferences();
  const [local, setLocal] = React.useState(false);
  if (preferences && objectName) {
    const shown = preferences.get(objectName).showEmptyFields === true;
    return { shown, toggle: () => preferences.update(objectName, { showEmptyFields: !shown }) };
  }
  return { shown: local, toggle: () => setLocal((s) => !s) };
}
