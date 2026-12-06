// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button, useIsMobile } from '@object-ui/components';
import { usePrintPage } from '@object-ui/react';
import type { DetailViewSection } from '@object-ui/types';
import { sectionEmptyFold } from './emptiness';
import { useDetailTranslation } from './useDetailTranslation';
import { useShowEmptyFields } from './useShowEmptyFields';

/**
 * `record:details.emptyFields: 'header-toggle'` — the one "Show N empty fields"
 * control for the whole block. It counts what the sections hide (the same
 * `sectionEmptyFold` each `DetailSection` asks) and shares the reader's
 * per-object choice with them. Nothing is drawn in edit mode, on a print page,
 * or when nothing is hidden.
 */
export const HeaderEmptyFieldsToggle: React.FC<{
  sections: DetailViewSection[];
  data: Record<string, unknown> | null | undefined;
  objectName?: string;
  isEditing: boolean;
}> = ({ sections, data, objectName, isEditing }) => {
  const isPrintPage = usePrintPage() !== null;
  const isMobile = useIsMobile();
  const { shown, toggle } = useShowEmptyFields(objectName);
  const { t } = useDetailTranslation();
  if (isEditing || isPrintPage) return null;
  let count = 0;
  for (const section of sections) {
    if (!Array.isArray(section?.fields)) continue;
    const f = sectionEmptyFold(section, data, { isEditing, isPrintPage, isMobile, mode: 'header-toggle' });
    if (f.shouldAutoHide || f.foldSection) count += f.emptyCount;
  }
  if (count === 0) return null;
  return (
    <div className="-ml-2">
      <Button type="button" variant="ghost" size="sm" onClick={toggle} data-empty-fields-toggle="header"
        className="h-11 sm:h-7 px-2 text-xs text-muted-foreground hover:text-foreground">
        {shown ? <EyeOff className="h-3.5 w-3.5 mr-1.5" /> : <Eye className="h-3.5 w-3.5 mr-1.5" />}
        {shown
          ? t('detail.hideEmptyFields', { defaultValue: 'Hide empty fields' })
          : t('detail.showEmptyFields', { count, defaultValue: 'Show {{count}} empty fields' })}
      </Button>
    </div>
  );
};
