---
'@object-ui/components': patch
---

fix(components): the data-table row hover is visible, and reaches the sticky cells

Clause-②: no
Metadata-protocol: unchanged

The row hovered to `bg-muted/40`, about one percent off a light page, and its sticky cells (selection, row number, frozen and pinned columns) suspended their tint and never changed. The row now hovers to a 6% `--foreground` wash (dark ink on a light page, light ink on a dark one) that the sticky cells read through `--os-row-tint`; a selected row keeps its own fill.
