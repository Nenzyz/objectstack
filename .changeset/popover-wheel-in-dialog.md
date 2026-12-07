---
"@object-ui/components": patch
---

fix(components): a `PopoverContent` opened inside a modal `Dialog` (e.g. a Lookup dropdown in a Create/Edit modal) scrolls with the mouse wheel and trackpad again. `react-remove-scroll` cancelled wheel/touchmove on the portaled popover because it sits outside the Dialog's lock shard; the popover now stops those events before they reach the lock's `document` listener.
