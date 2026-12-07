---
'@object-ui/fields': patch
---

fix(fields): a currency input's symbol no longer overlaps the amount

Clause-②: no
Metadata-protocol: none

The currency input drew its symbol absolutely positioned over a fixed left padding sized for `$`, so any longer symbol (`грн`, `CHF`, `PLN`) sat on top of the number (`грн80000`). The symbol and the number are now laid out as a flex input group, so a symbol of any length takes its own width. The symbol is also read with `currencyDisplay: 'narrowSymbol'`: UAH at `uk-UA` shows `₴`, and USD shows `$` at every locale rather than `US$` / `$US`.
