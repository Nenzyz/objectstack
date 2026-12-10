---
"@objectstack/spec": minor
"@objectstack/metadata": minor
"@objectstack/metadata-protocol": minor
"@object-ui/data-objectstack": minor
"@object-ui/app-shell": minor
---

CD2 (ADR-0157): a package that authors its metadata in TypeScript can register a design codec (`design-codec` service, `IDesignCodec` in `@objectstack/spec/contracts`). In development, Studio reads and writes that source through the dev-only `/api/v1/dev/design-source/*` doors (admin only, nothing mounted in production), shows a docked TypeScript pane, and re-reads the open item on the dev event stream.
