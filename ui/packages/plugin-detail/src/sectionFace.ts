// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** How a detail section is framed: `flat` (title + hairline), `card`, or `bare` (the grid alone). */
export type SectionFace = 'flat' | 'card' | 'bare';

/**
 * The one rule for how a detail section is framed (ADR-0085: page-scoped).
 * The synthesized default record page has no author keys and keeps its flat
 * face through `defaultRecordPage`; an authored page chooses with
 * `record:details.presentation`. A section's own `showBorder` overrides the
 * block default, and paper always prints the card face.
 */
export function resolveSectionFace(input: {
  presentation?: 'flat' | 'card';
  showBorder?: boolean;
  title?: string;
  collapsible?: boolean;
  defaultRecordPage: boolean;
  printPage: boolean;
}): SectionFace {
  const base: 'flat' | 'card' = input.presentation ?? (input.defaultRecordPage ? 'flat' : 'card');
  if (base === 'flat') {
    if (input.printPage || input.showBorder === true) return 'card';
    return 'flat';
  }
  if (!input.title && !input.collapsible && input.showBorder === false) return 'bare';
  return 'card';
}
