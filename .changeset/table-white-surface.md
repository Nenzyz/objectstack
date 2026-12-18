---
'@object-ui/components': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
---

fix(components): tables and related lists paint the `--card` surface, not the page canvas

Clause-②: no
Metadata-protocol: unchanged

Where the theme gives the page canvas (`--background`) a light gray so `--card` panels stand out, the data-table (wrapper, header, rows, sticky and pinned cells) and the `RelatedList` card were drawn on the canvas colour or transparent. They now paint `bg-card` (white in the light theme, the card surface in the dark one), and the row hover wash mixes over `--card` so it stays visible.
