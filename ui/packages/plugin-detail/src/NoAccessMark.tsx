/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Lock } from 'lucide-react';
import { useDetailTranslation } from './useDetailTranslation';

/**
 * ADR-0168 D1b / D3: the muted "no access" mark a reference-path cell draws for a
 * value the reader may not read. Never a value, never the empty-value glyph,
 * never an id: an empty value and a refused one stay distinguishable.
 */
export function NoAccessMark(): React.ReactElement {
  const { t } = useDetailTranslation();
  const label = t('detail.noAccess', { defaultValue: 'No access' });
  return (
    <span
      data-refused="true"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground"
      title={label}
    >
      <Lock className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
}
