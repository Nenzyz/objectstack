# ADR-0157: A package that authors its metadata in TypeScript declares a design codec, a dev-only service the designer calls to read and write that source

**Status**: Proposed (2026-12-10). Fork-only for now (operator decision D4); written so it can be offered upstream later.
- **Date**: 2026-12-10
- **Builds on**: [ADR-0049](./0049-no-unenforced-security-properties.md) (a declaration needs an enforcing reader; ten `contributes.*` members were retired for lacking one), [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) (the production customization sink is the native `.custom` overlay, moved by `os package export`).
- **Supersedes**: nothing.

## Context

Studio's designers write to the native environment database: a draft, then a published `.custom` overlay. A package whose items are *authored in TypeScript* (a literal `defineView`, or a page built from a helper vocabulary such as `section(name, fields)`) has a second sink: the source file. Today the two sinks diverge silently. Once an item is customized, the overlay replaces it whole, and later source edits no longer reach the running app.

In **development** a designer can close that gap: the server process has the project's `src/` on disk, so something that understands the package's source shape can read the file, apply a canvas edit as a text splice, and write the file back. In **production** none of that exists: the official image carries no `src/`, and the overlay is the correct and only sink.

What the platform lacks is a place for the package to say "I know how to read and write my own items". Three alternatives were weighed.

1. **A manifest key** (`contributes.designCodec`). Rejected by ADR-0049: a new declarative key needs an enforcing reader first, and the reader is the very code this record adds. A declaration with no code behind it is the failure ADR-0049 retired.
2. **Teach the fork's authored-source codemod the helper vocabulary.** Rejected: the codemod follows a runtime path through literals and treats only `define*` calls as identity. A helper that turns positional arguments into keys needs a per-helper lens, which is knowledge the package has and the platform must not.
3. **Code registered at package load.** A plugin already registers kernel services at load. A codec is such a service. This is the enforced channel ADR-0049 points at.

## Decision

### D1. The contract is a kernel service, `design-codec`

`@objectstack/spec/contracts` exports `IDesignCodec` and `IDesignCodecRegistry`. The metadata plugin registers the registry under the service name `design-codec` in `init()`. A package's plugin registers its codec with `registry.register(codec)` in `start()`. A codec declares the `packageId` that holds the items it understands and the `metadataTypes` it serves, and implements five methods:

| method | answers |
|---|---|
| `typings()` | `{ files: Record<path, string> }`, `.d.ts` text the code pane hands to the editor, so a helper call shows its signature |
| `locate(type, name)` | `{ path, text, anchors } \| null`, the source file that declares the item |
| `evaluate(type, name, text)` | `{ body } \| { diagnostics[] }`, the item body the text would produce, or TypeScript diagnostics with ranges |
| `applyPatch(type, name, before, after)` | `{ text, applied[], refused[{ kind, reason, path, line }] }`, the file text after a canvas edit, spliced at anchors, with every edit it declined named |
| `write(type, name, text)` | `{ path }`, the file written |

The platform never interprets `anchors`, `applied` or a refusal `kind`. They are opaque strings the codec and the designer pass between them for display.

### D2. Dev-only, by an enforced gate

The doors that expose the codec are mounted behind `isDevMetadataEndpointEnabled`, the single gate of the HMR door: an explicit `NODE_ENV=development`. Unset is production. Under any other value **nothing is mounted**: the routes answer 404 because they do not exist, not because a handler refused. The registrar returns `null`, as the HMR registrar does, so the caller cannot keep a handle to a door that is shut.

The doors are `/api/v1/dev/design-source/{typings,source,evaluate,apply,write}`. Because they are mounted on the host's raw app handle, they sit outside the REST auth seam. Each door therefore asks the plugin's `authorize` function for the platform-admin posture before it reads or writes, and answers 401 / 403 otherwise. The plugin builds `authorize` from the auth service. When there is no auth service the answer is 403, never open.

### D3. Production posture

No doors, no code pane. Customize writes the native `.custom` override, and `os package export` carries it. This record changes nothing there. The registry service exists in production (it is a plain object) but is empty unless a package registers into it, and a package should register only under `NODE_ENV=development`.

### D4. The refusal model

A codec may decline an edit. It says so by returning it in `refused[]` with a `kind`, a human `reason`, and the `path` and `line` of the site it could not splice. The designer then:

- shows a notice naming the kind and `path:line`;
- leaves the file unchanged;
- keeps the edit as an unpublished draft.

An item whose holder registered no codec answers the named refusal `NO_CODEC`, and Studio behaves as it did before this record. Refusal is a normal answer, not an error: HTTP 200 with `refused` non-empty.

### D5. The designer, in dev

When `source` answers for an item, Studio shows a docked TypeScript pane beside the canvas. Every canvas edit to a codec-held item flows canvas → draft → `apply` → pane text (and file, on Save). Per operator decision D1, in dev **Publish is disabled for a codec-held item**: the file is the sink, and a published overlay would silently shadow it. A pane edit flows `evaluate` → draft → Save → `write`. On the Data → Form tab the same loop runs over the form view's buffer, whose body, as the codec sees it, is `{ form: { sections } }`. After the dev server serves a body equal to the draft, the designer discards the draft.

### D6. Dev reload is hybrid

A source change reaches the running app by either of two routes, measured in the combined-designer spike: a *page* is re-ingested by the artifact watcher with no restart (about 15 s, no outage); a *view* or a *hook* body is stale until the server restarts (about 30 s, with an outage). The designer must not wait on the slower of the two. It subscribes to the existing dev stream `GET /api/v1/dev/metadata-events` and re-reads the open item on every `reload` and `metadata-change` frame, so it follows whichever route the change took, and again after the restart. The client method is `MetadataClient.subscribeDevEvents`.

### D7. The publish doors refuse a codec-held draft

In development (the same `isDevMetadataEndpointEnabled` condition), a draft whose item a registered design codec holds is never promoted to `active`. The metadata protocol's `promoteDraftForPublish`, the one place both publish doors promote through, refuses it with the named error `CODEC_HELD` (409). That covers Setup's item page, Studio and any API client, whatever route they take.

A draft's holder is any of: the package its draft row is keyed under, the package its body is stamped with, and, for a draft filed in an App's customization pair, the package named by its `overrides.package`.

For a package or App-level publish (`publishPackageDrafts`, which `holdsPackage` scopes) the rule is **refuse the whole request**, not skip the held items. That door is already all-or-nothing, so the refusal publishes nothing and leaves every draft pending, and `failed[]` names the held item with `CODEC_HELD`. Skipping would publish a package without the items its author just edited, silently; refusing tells the author what to do (edit the source, or discard the draft). **Held is decided per item**, by the predicate the doors and the Studio probe use: the codec's `locate(type, name)` answers non-null. A codec registered for a package and type holds only the items its source files declare. A page or view made in Studio inside that package is not held and publishes normally, and a package publish is refused only when it contains a draft that is. A `locate` that throws counts as held: in development refusing is the safe side, because an overlay that shadows source is not undone by a retry.

The candidate packages are a lookup aid, not a guarantee. A pair draft that declares no `overrides.package` and is keyed under no holder is not recognised; such a draft cannot exist for a name a code package ships, because the packaged-base write door refuses it at save (`undeclared_same_name`), and for any other name the codec does not locate the item. The rule covers draft **promotion** only. Direct active saves, rollback and import do not pass through `promoteDraftForPublish`, so D7 is not a guarantee that nothing can shadow source; it closes the door the designer and Setup's Publish use.

In production, behaviour is unchanged: the gate is closed and no codec lookup happens.

## Consequences

- A package with a TypeScript vocabulary can offer a code view and canvas-to-source editing without a fork change per helper.
- The platform stays ignorant of every package's helpers. No package or product name appears in the fork.
- The doors are a development tool. They are not an extension API, they are not ledgered as SDK surface, and nothing about them is promised to production deployments.
- Offering this upstream later is a matter of lifting `spec/contracts/design-codec.ts`, the registry, the door module and the pane. The fork carries no dependency from them on anything fork-specific.

## Verification

Fork tests drive a **fixture codec** (a toy helper vocabulary) through the doors and the pane. They cover: the dev gate (mounted under `development`, absent under `production`, `test` and unset); `NO_CODEC`; refusals; diagnostics; admin-only access; the pane's canvas-to-file and pane-to-draft loops; the discard after an equal body; and the HMR re-read. The mapping from acceptance criteria to tests is kept in `packages/metadata/src/routes/design-source-routes.test.ts`'s header.
