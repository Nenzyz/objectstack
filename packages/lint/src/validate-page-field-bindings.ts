// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078 — completeness] Field-reference integrity for page components
 * (issue #3583, assessment R3).
 *
 * `PageComponent.properties` is `z.record(z.string(), z.unknown())` — an
 * untyped bag. The typed prop schemas exist (`ComponentPropsMap` in
 * `@objectstack/spec/ui`) but nothing validates `properties` against them, so
 * every field name a component references ships exactly as typed. The HotCRM
 * audit found KPI cards and page headers bound to fields the object does not
 * have; each renders blank or falls back, and nothing reports the miss.
 *
 * Field-existence lint already exists for forms (`FORM_FIELD_UNKNOWN`),
 * semantic roles, and flow templates. This is the same check for pages, at the
 * same advisory severity: every consumer degrades gracefully (a missing field
 * is skipped, not crashed on), so a warning is the honest level.
 *
 * ── Which object a component binds ──────────────────────────────────────
 *
 * `dataSource.object` → `properties.object` → the page's `object`. A per-element
 * `dataSource` exists precisely so one page can bind several objects, and the
 * `element:*` family declares its own `object`; both must win over the page's.
 *
 * ── Why a hand-written descriptor table ─────────────────────────────────
 *
 * `ComponentPropsMap` cannot drive this rule: a Zod schema does not say which
 * of its `z.string()` props is a FIELD NAME (`RecordPathProps.statusField` and
 * `ElementImagePropsSchema.alt` are both plain strings), and the type universe is
 * open anyway — `PageComponent.type` is `z.union([PageComponentType,
 * z.string()])`, so unregistered types like `record:line_items` parse and are
 * authored in the wild. The table below names the field-bearing props
 * explicitly; an unknown component type is SKIPPED silently, never flagged.
 *
 * The table once also covered shapes the props schemas did not describe but
 * real pages authored anyway (`record:details` `sections[].fields[]` /
 * `hideFields[]`, the record picker's `labelField`). #5611 and #5775 settled
 * those the other way — the delivered shape got declared — so today every prop
 * this table names is a live (non-retired) key on its `ComponentPropsMap`
 * schema, and `component-field-specs-liveness.test.ts` pins that: a future
 * retirement that forgets this table turns that test red instead of leaving a
 * tombstoned key listed here as if it were still-valid spelling (commit cd584d559).
 *
 * ── Shared with the react page surface ──────────────────────────────────
 *
 * A `kind:'react'` page authors the SAME components, one surface over, as JSX
 * props instead of a `properties` bag (`<RecordHighlights fields={…}>`). The
 * extraction and the check are therefore exported — `COMPONENT_FIELD_SPECS`,
 * {@link componentFieldRefs}, {@link relatedListFieldRefs},
 * {@link indexObjectFields}, {@link checkFieldRefs} — and
 * `validate-react-page-props` runs them on the parsed JSX (#4340). Same table,
 * same skips, same rule id: the two surfaces agree on what counts as a field by
 * construction rather than by two lists that happen to match, which is the
 * drift #4330 had just finished removing from the system-field lists.
 *
 * ── Stored page sorts are not read here (#30093) ─────────────────────────
 *
 * A page `sort` is not a binding a renderer skips: it lowers into the list
 * door's ORDER BY, which answers an unknown name `400 INVALID_SORT` on the
 * first load and every load after it. So every page sort slot (a component's
 * `dataSource.sort`, a related list's `sort` and `parentDataSource.sort`, each
 * sort-carrying block's own `sort`, `interfaceConfig.sort`, an app page's
 * `record.sort`) is judged by `validateSortableFields`, under this family's
 * ids: `page-field-unknown` at `error`, `page-field-unprovisioned` at
 * `warning`. That member is the one the page publish door runs, so the miss
 * refuses the save instead of publishing a page that breaks on its first read.
 * Until #30093 this walk read two of those slots at `warning` and the rest
 * were read by nothing. The react surface's sort props are not page metadata
 * slots and keep their own reading in `validate-react-page-props`.
 */

export const PAGE_FIELD_UNKNOWN = 'page-field-unknown';
/**
 * [#8340] The reference RESOLVES to a registry-injected system column — so
 * {@link PAGE_FIELD_UNKNOWN} is right to stay silent — but the bound object is
 * ADR-0015 `external`, where the platform registers the anchor and provisions
 * no storage behind it. Always `warning`, on both consequences and including
 * the `queried` one that gates for a genuinely missing column: the existence
 * question has a closed oracle here and the provenance question does not (this
 * pass cannot see the remote schema, only that the platform stores nothing) —
 * #8116's severity reasoning, unchanged.
 */
export const PAGE_FIELD_UNPROVISIONED = 'page-field-unprovisioned';
/**
 * [#13855] A section's `group` names a field group the bound object does not
 * declare. The reference form inherits the section's whole membership from that
 * group, so a dangling key leaves the section with no members and it does not
 * render at all. Always `warning` — see `object-field-groups.ts` for why this
 * sits with the family's advisory findings rather than gating.
 */
export const PAGE_SECTION_GROUP_UNKNOWN = 'page-section-group-unknown';
/**
 * [#23013] A section's `count.field` resolves to a declared field that holds
 * ONE value, so the heading's `{{ count }}` can only ever read 0 or 1. The key
 * counts a multi-value field's values (`isMultiValueField`, the spec's one
 * answer to that question), and a count over a scalar renders a confident
 * number that means nothing — so this gates (`error`), like the existence
 * miss on the same key (`page-field-unknown`, `counted`).
 */
export const PAGE_SECTION_COUNT_NOT_MULTI_VALUE = 'page-section-count-not-multi-value';

/**
 * [ADR-0160 D5] The stage path over a reference field. Four ids, all `error`:
 * each names a `record:path` the console can only draw as a placeholder, or
 * draws against the author's intent.
 *
 * - `page-path-stagekey-invalid`: `stageKey` on a `statusField` that is not a
 *   reference, or naming no field of the referenced object, or a field that is
 *   not a unique single-valued text field (a key that can repeat resolves one
 *   stage to several records).
 * - `page-path-stages-unkeyed`: a reference `statusField` with authored
 *   `stages` and no `stageKey` — it can only draw the placeholder.
 * - `page-path-stage-duplicate`: one `stages[].value` listed twice on a keyed
 *   path (two slots would resolve to one record).
 * - `page-path-alternative-invalid`: `alternativeOf` naming no listed stage,
 *   itself, or a stage that is itself an alternative (no chains); on a `won`
 *   stage; or a `lost` stage whose `alternativeOf` is not a `won` stage.
 *
 * Key VALUES are data: whether `stages[].value` exists as a row is never
 * judged here. A consuming package judges its keys against its own seed rows.
 */
export const PAGE_PATH_STAGEKEY_INVALID = 'page-path-stagekey-invalid';
export const PAGE_PATH_STAGES_UNKEYED = 'page-path-stages-unkeyed';
export const PAGE_PATH_STAGE_DUPLICATE = 'page-path-stage-duplicate';
export const PAGE_PATH_ALTERNATIVE_INVALID = 'page-path-alternative-invalid';

/**
 * [ADR-0168 D1, D1b, D9] Three ids on `record:details` section fields and card
 * face.
 *
 * - `page-field-path-invalid` (`error`): a `<reference>.<field>` path that is
 *   not exactly one hop through a single-value `lookup`, `master_detail` or
 *   `user` field of the bound object to a field of its target. Each refusal
 *   names the segment at fault. A target object this stack does not declare is
 *   unknowable and not reported.
 * - `page-details-entry-span-conflict` (`error`): an entry carrying both
 *   `colSpan` and `span`, which say the same thing two ways. Checked here and
 *   not in the schema: a refinement is dropped from the published JSON Schema.
 * - `page-details-card-in-card` (`warning`): a `page:card` whose only child is
 *   a card-face `record:details`, which draws two frames round one panel.
 */
export const PAGE_FIELD_PATH_INVALID = 'page-field-path-invalid';
export const PAGE_DETAILS_ENTRY_SPAN_CONFLICT = 'page-details-entry-span-conflict';
export const PAGE_DETAILS_PROFILE_INVALID = 'page-details-profile-invalid';
export const PAGE_DETAILS_SUBTITLE_INVALID = 'page-details-subtitle-invalid';
export const PAGE_DETAILS_CARD_IN_CARD = 'page-details-card-in-card';
/**
 * - `page-details-required-when-unenforced` (`warning`, ADR-0168 D8): a page
 *   entry's `requiredWhen` on a field for which the object declares no
 *   `requiredWhen`, no `required` and no validation rule naming it. The page rule
 *   draws the marker and refuses the client save only; the server enforces what
 *   the object declares, so the two must agree.
 */
export const PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED = 'page-details-required-when-unenforced';

/**
 * [ADR-0168 D5] `record:metrics`, judged where the schema cannot (a refinement is dropped
 * from the published JSON Schema, and an object or field name is only known to the stack).
 *
 * - `page-metrics-not-record-page` (`error`): the block on a page whose `type` is not `record`.
 * - `page-metrics-object-unknown` (`error`): an aggregate over an object that neither this stack, a package of its artifact (a dependency) nor the platform provides.
 * - `page-metrics-field-unknown` (`error`): a tile, aggregate, filter or `relationshipValueField`
 *   field that its object does not declare.
 * - `page-metrics-relationship-invalid` (`error`): a `relationshipField` that is not a reference to
 *   the page object (or, with `relationshipValueField`, to the target of that parent field).
 * - `page-metrics-aggregate-field-required` (`error`): `sum`, `avg`, `min` or `max` without `field`.
 * - `page-metrics-too-many-tiles` (`error`): more than 6 tiles.
 */
export const PAGE_METRICS_NOT_RECORD_PAGE = 'page-metrics-not-record-page';
export const PAGE_METRICS_OBJECT_UNKNOWN = 'page-metrics-object-unknown';
export const PAGE_METRICS_FIELD_UNKNOWN = 'page-metrics-field-unknown';
export const PAGE_METRICS_RELATIONSHIP_INVALID = 'page-metrics-relationship-invalid';
export const PAGE_METRICS_AGGREGATE_FIELD_REQUIRED = 'page-metrics-aggregate-field-required';
export const PAGE_METRICS_TOO_MANY_TILES = 'page-metrics-too-many-tiles';

/**
 * [ADR-0168 D6] `page-aside-default-open-without-aside` (`error`): `asideDefaultOpen: true` on a
 * page that is not a `profile-rail` page placing a non-empty `aside` region. The key would parse
 * and open nothing.
 */
export const PAGE_ASIDE_DEFAULT_OPEN_WITHOUT_ASIDE = 'page-aside-default-open-without-aside';

export type PageFieldSeverity = 'error' | 'warning';

export interface PageFieldFinding {
  /**
   * `warning` on every surface this rule itself walks — page renderers skip an
   * unknown field rather than fail. The shared {@link checkFieldRefs} core also
   * serves the react page surface, where one batch of refs reaches a QUERY
   * rather than a renderer and gates instead; see {@link FieldRefConsequence}.
   */
  severity: PageFieldSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `page "task_detail" · record:highlights`. */
  where: string;
  /** Config path, e.g. `pages[0].regions[1].components[0].properties.fields[2]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

import { walkPageComponents, type AnyRec } from './page-walk.js';
import { filterGroupRules } from './filter-walk.js';
// Real pages DO reference registry-injected columns — e.g. `sys_user.page.ts`
// lists `created_at` in a related-list's columns — so the shared set is load-
// bearing here, not merely defensive.
import {
  SYSTEM_FIELDS,
  indexUnprovisionedAnchors,
  unprovisionedAnchorCause,
  unprovisionedAnchorFix,
} from './system-fields.js';
// [#13855] The field-group reference question, shared with `validate-form-layout`
// so both layout escape hatches resolve a `section.group` against one index.
import {
  checkSectionGroupRefs,
  indexObjectFieldGroups,
  sectionGroupRefs,
  type SectionGroupRef,
} from './object-field-groups.js';
import { indexObjectGraph, objectsAsServed, recordsOf, resolveFieldPath, suggestName, type ObjectGraph } from './object-graph.js';
// [#23013] The one answer to "does this field hold several values?" — the
// predicate storage, the aggregate answer and the generator already ask.
import { isMultiValueField } from '@objectstack/spec/data';
import { isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { artifactProvidedObjectNames } from './validate-object-references.js';

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A field reference found in a props bag, with the path that located it. */
export interface FieldRef {
  name: string;
  path: string;
}

/**
 * Pull field names out of a value that may be a bare string, a `{field}` or
 * `{name}` record, or an array of either — the three shapes the component props
 * use interchangeably (`record:highlights` keys its object form `name`, while
 * columns/sort/filter key theirs `field`).
 */
export function fieldRefsFrom(value: unknown, basePath: string): FieldRef[] {
  const out: FieldRef[] = [];
  const one = (v: unknown, path: string) => {
    const bare = strName(v);
    if (bare) {
      out.push({ name: bare, path });
      return;
    }
    if (!isRec(v)) return;
    const named = strName(v.field) ?? strName(v.name);
    if (named) out.push({ name: named, path: `${path}.${strName(v.field) ? 'field' : 'name'}` });
  };
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) one(value[i], `${basePath}[${i}]`);
  } else {
    one(value, basePath);
  }
  return out;
}

/**
 * [#28020] Field references in a view filter LIST — the `ViewFilterRule` array
 * a list page's `filterBy` and a related list's `filter` carry.
 *
 * Plain rules are ordinary {@link fieldRefsFrom} work. An any-of group element
 * (`{ or: [rule, ...] }`) names no field of its own, so its rules are read in
 * its place: {@link fieldRefsFrom} alone finds neither `field` nor `name` on the
 * group and would skip every field the group's rules filter by.
 */
function filterFieldRefs(value: unknown, basePath: string): FieldRef[] {
  if (!Array.isArray(value)) return fieldRefsFrom(value, basePath);
  const out: FieldRef[] = [];
  for (let i = 0; i < value.length; i++) {
    const rules = filterGroupRules(value[i]);
    out.push(...(rules ? fieldRefsFrom(rules, `${basePath}[${i}].or`) : fieldRefsFrom(value[i], `${basePath}[${i}]`)));
  }
  return out;
}

/**
 * Field references in a `sort` value.
 *
 * The structured form (`[{ field, order }]`) is ordinary {@link fieldRefsFrom}
 * work. The LEGACY bare-string form is not: `ListViewSchema.sort` still accepts
 * `"created_at desc"`, where the string names ONE field followed by a direction
 * word — so reading the whole string as a field name reports `"created_at desc"`
 * as unknown, a finding whose "field" the author never wrote. Read its head
 * instead, which is exactly what the renderer does with it.
 */
export function sortFieldRefs(value: unknown, basePath: string): FieldRef[] {
  if (typeof value === 'string') {
    const head = value.trim().split(/\s+/)[0];
    return head ? [{ name: head, path: basePath }] : [];
  }
  return fieldRefsFrom(value, basePath);
}

/**
 * Per-component-type descriptor: which `properties` paths hold field names, and
 * whether they resolve against this component's own object or another one.
 *
 * `props` entries are read from `component.properties`. Entries under
 * `nestedSections` walk `properties.<key>[].fields[]` — the section shape real
 * pages author for `record:details`.
 */
export interface ComponentFieldSpec {
  /** Props holding field names bound to the component's resolved object. */
  props?: readonly string[];
  /** Props holding `{...}[]` section objects whose `fields[]` are field names. */
  nestedSections?: readonly string[];
}

export const COMPONENT_FIELD_SPECS: Readonly<Record<string, ComponentFieldSpec>> = {
  'record:highlights': { props: ['fields'] },
  // `sections` (object form) and `hideFields` are what every real page authors,
  // and since #5611 they are what `RecordDetailsProps` declares — this model and
  // the spec agree. (Before that, `sections` was declared as an ID `string[]`
  // and `hideFields` not at all; both survived only because `properties` is
  // unvalidated.)
  'record:details': { props: ['fields', 'hideFields'], nestedSections: ['sections'] },
  'record:path': { props: ['statusField'] },
  'element:number': { props: ['field'] },
  // `element:filter` had a `{ props: ['fields'] }` entry until #9220 retired the
  // whole element at element grain (ADR-0049 — no renderer ever shipped for it).
  // Every `ElementFilterProps` key is a `retiredKey()` tombstone now, so no
  // spec-conformant page carries `fields` on it, and the #5068 props gate
  // reports an authored one by name with the element-retirement prescription —
  // the same #5775 residue class (commit cd584d559) as the record-picker entries below.
  // `element:form` had the same `{ props: ['fields'] }` entry until #9249
  // retired that element the same way (ADR-0049, the #9220 shape one element
  // over); its tombstones' prescription names the live replacement, the
  // object-bound `object-form` block.
  // `labelField` is the one field-bearing prop this element declares. Its former
  // companions `displayField` (renamed to `labelField`, ADR-0087 D2) and
  // `searchFields` (deleted, ADR-0049) were retired in #5775 and are
  // `retiredKey()` tombstones on `ElementRecordPickerPropsSchema` — so no
  // spec-conformant page carries either, and this rule's job (resolve a field
  // NAME against the object) is not the question a retired key raises (commit cd584d559).
  //
  // A non-conformant page that writes one anyway is not left unattended: the
  // #5068 props gate refuses the key as an `error` at `os validate` /
  // `os build` / `os lint`, with its rename/delete prescription (every other
  // finding of that gate is an `error` too). That gate is CLI-only and lives in a
  // different registry (`authoring-rules`) from this suite, so it neither
  // precedes nor suppresses this rule — what these two entries actually added
  // was a SECOND finding, saying a field named by a key that no longer exists
  // does not exist either.
  // The prescription is the useful half; this half was noise on top of it.
  'element:record_picker': { props: ['labelField'] },
};

/**
 * `record:related_list` is special: its `columns`/`sort`/`filter` resolve
 * against the RELATED object (`properties.objectName`), not the page's object,
 * so it cannot ride the generic table.
 */
export const RELATED_LIST_TYPE = 'record:related_list';

/**
 * The field references a component's props bag holds, per
 * {@link COMPONENT_FIELD_SPECS}. `null` for a type with no descriptor —
 * unregistered / non-field components are skipped silently, never flagged.
 *
 * `basePath` is the path of the props bag itself, and `sep` joins a prop name
 * onto it: `.` for a metadata page (`…components[0].properties.fields[2]`),
 * ` › ` for react source, whose props live inside one opaque `source` string
 * and so are addressed the way #4329 established (`pages[0].source › fields[2]`).
 */
export function componentFieldRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): FieldRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: FieldRef[] = [];
  for (const key of spec.props ?? []) {
    refs.push(...fieldRefsFrom(props[key], `${basePath}${sep}${key}`));
  }
  for (const key of spec.nestedSections ?? []) {
    const sections = Array.isArray(props[key]) ? (props[key] as unknown[]) : [];
    for (let si = 0; si < sections.length; si++) {
      const section = sections[si];
      // A non-object entry yields nothing here, which is right: lint runs on
      // unvalidated `properties`, so it must survive off-spec input rather than
      // throw on it. (Until #5611 the ID `string[]` this skips was the shape
      // `RecordDetailsProps` declared; it declares the object form now, so this
      // is a defensive guard rather than a divergence from the spec.)
      if (!isRec(section)) continue;
      refs.push(...fieldRefsFrom(section.fields, `${basePath}${sep}${key}[${si}].fields`));
    }
  }
  return refs;
}

/**
 * [#13855] The `group` references a component's section props hold — the same
 * `nestedSections` list {@link componentFieldRefs} walks, asked the other
 * question. Read from that one descriptor table on purpose: a component that
 * grows sections is covered by both checks in one edit, instead of gaining the
 * field check and silently missing the group one.
 *
 * `null` for a type with no descriptor, matching {@link componentFieldRefs}.
 */
export function componentSectionGroupRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): SectionGroupRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: SectionGroupRef[] = [];
  for (const key of spec.nestedSections ?? []) {
    refs.push(...sectionGroupRefs(props[key], `${basePath}${sep}${key}`, sep));
  }
  return refs;
}

/**
 * [#23013] The `count.field` references a component's sections hold — the
 * field each section heading counts. Same `nestedSections` descriptor as
 * {@link componentFieldRefs} and {@link componentSectionGroupRefs}, a third
 * question asked of the same sections, and kept apart from the first because
 * a miss here fails differently: a section's `fields[]` entry that resolves to
 * nothing is skipped by the renderer, while a heading that counts nothing
 * reads 0 on every record (see {@link FieldRefConsequence} `counted`).
 *
 * Off-spec input is survived, not thrown on: a non-object `count` or a
 * non-string `field` yields nothing (the component-props pass reports the
 * shape).
 */
export function componentSectionCountRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): FieldRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: FieldRef[] = [];
  for (const key of spec.nestedSections ?? []) {
    const sections = Array.isArray(props[key]) ? (props[key] as unknown[]) : [];
    for (let si = 0; si < sections.length; si++) {
      const section = sections[si];
      if (!isRec(section) || !isRec(section.count)) continue;
      const name = strName(section.count.field);
      if (name) refs.push({ name, path: `${basePath}${sep}${key}[${si}].count.field` });
    }
  }
  return refs;
}

/**
 * [#23013] The second question a counted field raises once it EXISTS: does it
 * hold several values? Asked only of a leaf the object graph resolves (`ok`) —
 * existence stays {@link checkFieldRefs}'s question, so a name that resolves to
 * nothing is reported once, there, and never twice. A dotted path is skipped
 * for the same reason {@link checkFieldRefs} skips it (the spec refuses one at
 * parse), and so is a leaf whose definition carries no `type` (the driver's
 * `id`: not answerable here, which is not the same as single-valued).
 */
export function checkSectionCountRefs(
  refs: readonly FieldRef[],
  objectName: string | undefined,
  graph: ObjectGraph,
  where: string,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!objectName) return findings;
  for (const ref of refs) {
    if (ref.name.includes('.')) continue;
    const verdict = resolveFieldPath(graph, objectName, ref.name);
    if (!verdict || verdict.kind !== 'ok') continue;
    const type = verdict.meta?.type;
    if (type === undefined) continue;
    if (isMultiValueField({ type, multiple: verdict.meta?.multiple === true })) continue;
    findings.push({
      severity: 'error',
      rule: PAGE_SECTION_COUNT_NOT_MULTI_VALUE,
      where,
      path: ref.path,
      message:
        `field "${ref.name}" on object "${objectName}" is a single-value \`${type}\` field, so the ` +
        'section heading\'s `{{ count }}` can only ever read 0 or 1 — a number that looks like a ' +
        'count and is not one.',
      // [#22161] One remedy line; which field types take `multiple: true` is
      // `os explain page-section-count-not-multi-value`.
      hint:
        'Count a multi-value field (`multiselect`, `checkboxes`, `tags`, or one declared with ' +
        '`multiple: true`), or list this field in the section\'s `fields` to show its value.',
    });
  }
  return findings;
}

/** object name → field name → its raw definition. Both `fields` shapes resolve. */
function indexFieldDefs(stack: AnyRec): Map<string, Map<string, AnyRec>> {
  const out = new Map<string, Map<string, AnyRec>>();
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (!name) continue;
    const defs = new Map<string, AnyRec>();
    for (const f of recordsOf(obj.fields)) {
      const fn = strName(f.name);
      if (fn) defs.set(fn, f);
    }
    out.set(name, defs);
  }
  return out;
}

const KEY_TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'textarea', 'email', 'url', 'phone']);
const REFERENCE_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/**
 * [ADR-0160 D5] Judge one `record:path` block's keyed-stage declarations
 * against the bound stack. Every question that needs a definition the stack
 * does not hold is skipped (ADR-0072 D1, "unknowable").
 */
export function checkRecordPathStages(
  props: AnyRec,
  base: string,
  objectName: string | undefined,
  defs: ReadonlyMap<string, ReadonlyMap<string, AnyRec>>,
  where: string,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  const push = (rule: string, path: string, message: string, hint: string) =>
    findings.push({ severity: 'error', rule, where, path, message, hint });

  const statusField = strName(props.statusField);
  const stageKey = strName(props.stageKey);
  const stages = Array.isArray(props.stages) ? props.stages.filter(isRec) : [];
  const fieldDef = objectName && statusField ? defs.get(objectName)?.get(statusField) : undefined;
  const fieldType = fieldDef ? strName(fieldDef.type) : undefined;
  const isReference = fieldType !== undefined && REFERENCE_TYPES.has(fieldType);

  if (stageKey !== undefined && fieldType !== undefined && !isReference) {
    push(
      PAGE_PATH_STAGEKEY_INVALID,
      `${base}.stageKey`,
      `\`stageKey\` "${stageKey}" is set, but statusField "${statusField}" on object "${objectName}" is a ` +
        `\`${fieldType}\` field, not a lookup or master_detail, so there is no referenced object to key.`,
      'Remove `stageKey`; a select path reads its stages from the field\'s options.',
    );
  }

  if (isReference && stageKey === undefined && stages.length > 0) {
    push(
      PAGE_PATH_STAGES_UNKEYED,
      `${base}.stages`,
      `statusField "${statusField}" on object "${objectName}" is a reference, so its stored value is a record id ` +
        'an author cannot write, and `stages` without a `stageKey` can only draw the placeholder.',
      'Set `stageKey` to a unique text field of the referenced object (for example `code`) and list its values in `stages[].value`.',
    );
  }

  const target = isReference && fieldDef ? strName(fieldDef.reference) : undefined;
  if (isReference && stageKey !== undefined && target) {
    const targetDefs = defs.get(target);
    if (targetDefs) {
      const keyDef = targetDefs.get(stageKey);
      if (!keyDef) {
        push(
          PAGE_PATH_STAGEKEY_INVALID,
          `${base}.stageKey`,
          `\`stageKey\` "${stageKey}" names no field of "${target}", the object "${statusField}" references.`,
          `Name a field of "${target}": ${suggestName(stageKey, targetDefs.keys())}`,
        );
      } else {
        const keyType = strName(keyDef.type);
        const unique = keyDef.unique === true || keyDef.unique === 'organization' || keyDef.unique === 'global';
        if (keyType !== undefined && (!KEY_TEXT_TYPES.has(keyType) || keyDef.multiple === true)) {
          push(
            PAGE_PATH_STAGEKEY_INVALID,
            `${base}.stageKey`,
            `\`stageKey\` "${stageKey}" on "${target}" is a ${keyDef.multiple === true ? 'multi-value ' : ''}\`${keyType}\` field; ` +
              'a key must be a single-valued text field.',
            'Use a `text` field that identifies the stage (for example `code`).',
          );
        } else if (!unique) {
          push(
            PAGE_PATH_STAGEKEY_INVALID,
            `${base}.stageKey`,
            `\`stageKey\` "${stageKey}" on "${target}" is not unique, so one key could resolve to several stage records.`,
            `Declare \`unique: true\` (or \`'organization'\`) on "${target}.${stageKey}".`,
          );
        }
      }
    }
  }

  // Duplicates: only on a keyed path (a select path's repeated value predates this rule).
  const keyed = isReference && stageKey !== undefined;
  const values = stages.map((st) => strName(st.value));
  if (keyed) {
    const seen = new Set<string>();
    values.forEach((v, i) => {
      if (v === undefined) return;
      if (seen.has(v)) {
        push(
          PAGE_PATH_STAGE_DUPLICATE,
          `${base}.stages[${i}].value`,
          `stage "${v}" is listed more than once, so two slots would resolve to one stage record.`,
          'List each stage once; model an alternative with `alternativeOf`.',
        );
      }
      seen.add(v);
    });
  }

  const byValue = new Map<string, AnyRec>();
  stages.forEach((st, i) => {
    const v = values[i];
    if (v !== undefined && !byValue.has(v)) byValue.set(v, st);
  });
  stages.forEach((st, i) => {
    const alt = strName(st.alternativeOf);
    if (alt === undefined) return;
    const at = `${base}.stages[${i}].alternativeOf`;
    const me = values[i];
    const parent = byValue.get(alt);
    const bad = (why: string, fix: string) => push(PAGE_PATH_ALTERNATIVE_INVALID, at, `stage "${me ?? `#${i}`}": ${why}`, fix);
    if (alt === me) bad('`alternativeOf` names the stage itself.', 'Name another stage\'s `value`.');
    else if (!parent) bad(`\`alternativeOf\` "${alt}" is not a listed stage.`, 'List the parent stage in `stages`, or fix the value.');
    else if (strName(parent.alternativeOf) !== undefined) bad(`\`alternativeOf\` "${alt}" is itself an alternative; chains are not drawn.`, 'Point at the slot\'s own stage.');
    else if (st.terminal === 'won') bad('a `terminal: \'won\'` stage cannot be an alternative.', 'Remove `alternativeOf`, or the `won` terminal.');
    else if (st.terminal === 'lost' && parent.terminal !== 'won') bad('a `terminal: \'lost\'` alternative must name the `won` stage it replaces.', 'Point `alternativeOf` at the `won` stage.');
  });

  return findings;
}

/** A `record:related_list` props bag, split by which object each batch resolves against. */
export interface RelatedListFieldRefs {
  /** The related (child) object this list renders — `properties.objectName`. */
  relatedObject: string | undefined;
  /** Refs resolved against {@link relatedObject}. */
  related: FieldRef[];
  /** Refs resolved against the PARENT object (the record the list hangs off). */
  parent: FieldRef[];
  /** The Add picker's own object, and the refs resolved against it. */
  pickerObject: string | undefined;
  picker: FieldRef[];
}

/**
 * Split a `record:related_list` props bag into its three object scopes. Shared
 * so the react `<RecordRelatedList>` block and the metadata component cannot
 * disagree about which object each prop addresses — the exact confusion #4340
 * found published under one prop name.
 */
export function relatedListFieldRefs(
  props: AnyRec,
  basePath: string,
  sep = '.',
): RelatedListFieldRefs {
  const add = isRec(props.add) ? props.add : undefined;
  const picker = add && isRec(add.picker) ? add.picker : undefined;
  const at = (key: string) => `${basePath}${sep}${key}`;
  return {
    relatedObject: strName(props.objectName),
    related: [
      ...fieldRefsFrom(props.columns, at('columns')),
      ...sortFieldRefs(props.sort, at('sort')),
      ...filterFieldRefs(props.filter, at('filter')),
      ...fieldRefsFrom(props.relationshipField, at('relationshipField')),
      ...(add ? fieldRefsFrom(add.linkField, at('add.linkField')) : []),
    ],
    parent: fieldRefsFrom(props.relationshipValueField, at('relationshipValueField')),
    pickerObject: picker ? strName(picker.object) : undefined,
    picker: picker
      ? [
          ...fieldRefsFrom(picker.valueField, at('add.picker.valueField')),
          ...fieldRefsFrom(picker.labelField, at('add.picker.labelField')),
        ]
      : [],
  };
}

/** object name → its declared field names. Both `fields` shapes resolve. */
export function indexObjectFields(stack: AnyRec): Map<string, Set<string>> {
  const objectFields = new Map<string, Set<string>>();
  if (!isRec(stack)) return objectFields;
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (!name) continue;
    const names = new Set<string>();
    for (const f of recordsOf(obj.fields)) {
      const fn = strName(f.name);
      if (fn) names.add(fn);
    }
    objectFields.set(name, names);
  }
  return objectFields;
}

/**
 * How a miss on this batch of refs fails at runtime — the two calls this
 * package makes, named so the message and the severity cannot drift apart.
 *
 * - `skipped` (default): the consumer drops the unknown name and renders the
 *   rest. Advisory, like every other field-existence rule.
 * - `queried`: the name reached a QUERY. An unknown column in a predicate
 *   matches no row (`SqlDriver` swallows the driver's "no such column" and
 *   returns `[]`), so the surface renders an empty list that is
 *   indistinguishable from "there is no data" — the silent-zero failure
 *   `filter-token-unknown` and `validate-flow-template-paths`' filter-position
 *   call both gate on. Gating.
 * - `counted` [#23013]: the name is the field a section heading COUNTS
 *   (`sections[].count.field`). Nothing is skipped: the heading still renders,
 *   with a count of 0 on every record — a number indistinguishable from a
 *   record that really holds no values, the same silent-zero shape as
 *   `queried`. Gating.
 */
export type FieldRefConsequence = 'skipped' | 'queried' | 'counted';

/** What a miss does, per consequence — one table so message and severity cannot drift. */
const FIELD_REF_MISS: Readonly<Record<FieldRefConsequence, { unknown: string; unprovisioned: string }>> = {
  skipped: {
    unknown: 'the component silently skips it, so it never renders.',
    unprovisioned: ' — the component renders it, blank, on every record.',
  },
  queried: {
    unknown:
      'it is used in a QUERY, so the predicate can never match: the surface ' +
      'renders an empty result that looks exactly like "there is no data".',
    unprovisioned:
      ' — it is used in a QUERY, so the predicate can never match a real value: on ' +
      'SQLite it silently degrades to constant-false and the surface renders an empty ' +
      'result that looks exactly like "there is no data".',
  },
  counted: {
    unknown:
      'it is the field a section heading COUNTS, so the heading reads 0 on every record — ' +
      'a count that looks exactly like "this record holds no values".',
    unprovisioned: ' — it is the field a section heading counts, so the heading reads 0 on every record.',
  },
};

/**
 * Check one batch of refs against `objectName`'s declared fields.
 *
 * Bails out entirely when the object is not defined in this stack — it may come
 * from another installed package, and we cannot judge fields on a schema we
 * cannot see (the same skip the flow/widget rules use).
 */
export function checkFieldRefs(
  refs: readonly FieldRef[],
  objectName: string | undefined,
  objectFields: ReadonlyMap<string, Set<string>>,
  where: string,
  consequence: FieldRefConsequence = 'skipped',
  // [#8340] `objectName -> its unprovisioned injected anchors`
  // ({@link indexUnprovisionedAnchors}). OPTIONAL, and its absence means
  // exactly one thing: this caller did not build the index, so the provenance
  // question goes unasked and only the existence one is answered — the
  // pre-#8340 behaviour, preserved for out-of-repo callers of this exported
  // core (cloud graph-lint, the AI authoring path). Every in-repo caller passes
  // it: `validatePageFieldBindings` below, and `checkBlockFieldProps` in
  // `validate-react-page-props`.
  //
  // [commit 8798cd2a6] What NOTICES if one stops is a behaviour test through the
  // top-level entry point — nothing else can. No CI gate reads call sites:
  // `check-cross-package-test-inputs`, named here until commit 8798cd2a6, is an
  // input-scoping gate (it decides which packages CI runs and how the `test`
  // task cache is keyed, from a declared glob list) and has no view of
  // argument passing. Measured by dropping the argument at each site: both
  // entry seams go red — "warns on a highlights binding over an unprovisioned
  // anchor" in this file's test, and "reaches the FILTER position through the
  // shared core" in validate-react-page-props.test.ts, which also covers the
  // `queried` call inside `checkBlockFieldProps`. The other four calls inside
  // `checkBlockFieldProps` are threaded by convention only — dropping the
  // index there leaves the whole lint suite green (#8943).
  unprovisionedAnchors?: ReadonlyMap<string, ReadonlySet<string>>,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!objectName) return findings; // nothing to resolve against
  const known = objectFields.get(objectName);
  if (!known) return findings; // cross-package object — unknowable here
  const anchors = unprovisionedAnchors?.get(objectName);
  for (const ref of refs) {
    // A relationship path (`account.name`) is resolved by the query engine,
    // not a base column, so it cannot be judged here.
    if (ref.name.includes('.')) continue;
    if (known.has(ref.name) || SYSTEM_FIELDS.has(ref.name)) {
      // [#8340] Existence answered "yes"; provenance is a second question, and
      // the membership test above keeps owning the first one. An injected
      // anchor on a federated object is addressable and empty: in a QUERY the
      // predicate degrades to constant-false (an empty result that reads as
      // "there is no data"), in a display binding the column renders blank on
      // every record.
      if (anchors?.has(ref.name)) {
        findings.push({
          severity: 'warning',
          rule: PAGE_FIELD_UNPROVISIONED,
          where,
          path: ref.path,
          message:
            `field "${ref.name}" resolves on object "${objectName}", but ` +
            `${unprovisionedAnchorCause(objectName, ref.name)}` +
            FIELD_REF_MISS[consequence].unprovisioned,
          // [#22161] The shared one-line anchor fix; how to vouch for or opt
          // out of the anchor is `os explain page-field-unprovisioned`.
          hint: unprovisionedAnchorFix(objectName, ref.name),
        });
      }
      continue;
    }
    findings.push({
      severity: consequence === 'skipped' ? 'warning' : 'error',
      rule: PAGE_FIELD_UNKNOWN,
      where,
      path: ref.path,
      message:
        `field "${ref.name}" is not a field on object "${objectName}" — ` +
        FIELD_REF_MISS[consequence].unknown,
      // [#22161] One remedy line and the nearest declared field; the object's
      // field list is no longer echoed, and the exact-match rule is
      // `os explain page-field-unknown`.
      hint: `Fix the field name, or add "${ref.name}" to ${objectName}.${suggestName(ref.name, known)}`,
    });
  }
  return findings;
}

/**
 * [#30093] Is `ref` one a related list's `sort` prop yielded? A STORED page
 * sort lowers into the list door's ORDER BY, which answers an unknown name
 * `400 INVALID_SORT` on every load, so it is not the `skipped` miss this pass
 * grades: `validateSortableFields` asks every page sort slot existence,
 * provenance and sortability, under this family's ids, and it is the member the
 * page publish door runs. {@link relatedListFieldRefs} keeps yielding the
 * sort refs for its out-of-repo callers; only this walk sets them aside.
 */
function isPageSortRef(ref: FieldRef, propsPath: string): boolean {
  const sortPath = `${propsPath}.sort`;
  return ref.path === sortPath || ref.path.startsWith(`${sortPath}[`) || ref.path.startsWith(`${sortPath}.`);
}

/** Field types a one-hop path may start from (single-value only). */
const PATH_REFERENCE_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

/**
 * [ADR-0168 D1b, D3] Judge one `<reference>.<field>` path against the object the
 * path resolves on: exactly one hop, through a single-value reference of that
 * object, to a field of its target. Shared by `record:details` (the page object)
 * and `record:related_list` columns (the child object).
 */
function judgeReferencePath(
  push: (rule: string, path: string, message: string, hint: string, severity?: PageFieldSeverity) => unknown,
  objectName: string | undefined,
  boundDefs: ReadonlyMap<string, AnyRec> | undefined,
  defs: ReadonlyMap<string, ReadonlyMap<string, AnyRec>>,
  name: string,
  path: string,
  shown: string = name,
): void {
    const segments = name.split('.');
    if (segments.length > 2) {
      push(
        PAGE_FIELD_PATH_INVALID,
        path,
        `"${shown}" is ${segments.length - 1} hops long; a field path is exactly one hop (\`<reference>.<field>\`).`,
        `Write one hop, for example "${segments[0]}.${segments[1]}". A value two references away needs a field on the nearer object.`,
      );
      return;
    }
    const [reference, targetField] = segments;
    if (!reference || !targetField) {
      push(PAGE_FIELD_PATH_INVALID, path, `"${shown}" is not a \`<reference>.<field>\` path: a segment is empty.`, 'Write both segments.');
      return;
    }
    if (!boundDefs) return; // the bound object is not declared in this stack: unknowable
    const refDef = boundDefs.get(reference);
    if (!refDef) {
      push(
        PAGE_FIELD_PATH_INVALID,
        path,
        `"${shown}": "${reference}" is not a field on object "${objectName}".`,
        `Name a reference field of "${objectName}": ${suggestName(reference, boundDefs.keys())}`,
      );
      return;
    }
    const refType = strName(refDef.type);
    if (refType === undefined || !PATH_REFERENCE_TYPES.has(refType) || refDef.multiple === true) {
      push(
        PAGE_FIELD_PATH_INVALID,
        path,
        `"${shown}": "${reference}" on object "${objectName}" is ${
          refDef.multiple === true ? 'a multi-value ' : 'a '
        }\`${refType ?? 'untyped'}\` field, not a single-value lookup, master_detail or user reference.`,
        'A path starts from a single-value reference. Use the reference field itself to show the related record.',
      );
      return;
    }
    const target = refType === 'user' ? (strName(refDef.reference) ?? 'sys_user') : strName(refDef.reference);
    const targetDefs = target ? defs.get(target) : undefined;
    if (!targetDefs) return; // the target object is not declared in this stack: unknowable
    if (!targetDefs.has(targetField) && !SYSTEM_FIELDS.has(targetField)) {
      push(
        PAGE_FIELD_PATH_INVALID,
        path,
        `"${shown}": "${targetField}" is not a field on object "${target}", which "${reference}" references.`,
        `Name a field of "${target}": ${suggestName(targetField, targetDefs.keys())}`,
      );
    }
  }

/**
 * [ADR-0168 D3] Judge the one-hop reference paths in a `record:related_list`'s
 * `columns` (a string, or `ListColumn.field`) against the CHILD object.
 * Runs on unvalidated props, so a non-object / non-string item is skipped.
 */
export function checkRelatedListColumnPaths(
  props: AnyRec,
  base: string,
  childObject: string | undefined,
  defs: ReadonlyMap<string, ReadonlyMap<string, AnyRec>>,
  where: string,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  const push = (rule: string, path: string, message: string, hint: string, severity: PageFieldSeverity = 'error') =>
    findings.push({ severity, rule, where, path, message, hint });
  const boundDefs = childObject ? defs.get(childObject) : undefined;
  const columns = Array.isArray(props.columns) ? (props.columns as unknown[]) : [];
  for (let ci = 0; ci < columns.length; ci++) {
    const item = columns[ci];
    const named = typeof item === 'string' ? item : isRec(item) ? strName(item.field) : undefined;
    if (!named || !named.includes('.')) continue;
    judgeReferencePath(push, childObject, boundDefs, defs, named, typeof item === 'string' ? `${base}.columns[${ci}]` : `${base}.columns[${ci}].field`);
  }
  return findings;
}

/** Reference field types a metrics `relationshipField` may be. */
const METRICS_REFERENCE_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

/**
 * [ADR-0168 D5] Judge one `record:metrics` block: record pages only, at most 6 tiles, and each
 * tile's object, fields and relationship against the stack's objects. Runs on unvalidated
 * props, so any non-object member is skipped.
 */
export function checkRecordMetrics(
  props: AnyRec,
  base: string,
  pageType: string | undefined,
  pageObject: string | undefined,
  defs: ReadonlyMap<string, ReadonlyMap<string, AnyRec>>,
  where: string,
  /** [FC-FORK-FIX3] Object names the artifact's other packages provide: not this stack's, but not unknown. */
  providedElsewhere: ReadonlySet<string> = new Set(),
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  const push = (rule: string, path: string, message: string, hint: string) =>
    findings.push({ severity: 'error', rule, where, path, message, hint });
  if (pageType !== undefined && pageType !== 'record') {
    push(
      PAGE_METRICS_NOT_RECORD_PAGE,
      base,
      `\`record:metrics\` is a record-page block, and this page's type is "${pageType}".`,
      'Place the block on a page with `type: \'record\'`, or use `element:number` for a figure on another page.',
    );
  }
  const tiles = Array.isArray(props.tiles) ? (props.tiles as unknown[]) : [];
  if (tiles.length > 6) {
    push(
      PAGE_METRICS_TOO_MANY_TILES,
      `${base}.tiles`,
      `${tiles.length} tiles; \`record:metrics\` draws 1 to 6.`,
      'Keep the six figures that matter, or split the row into two blocks.',
    );
  }
  const pageDefs = pageObject ? defs.get(pageObject) : undefined;
  const hasField = (d: ReadonlyMap<string, AnyRec> | undefined, name: string) => !d || d.has(name) || SYSTEM_FIELDS.has(name);

  const judgeRecordField = (name: string | undefined, path: string) => {
    if (!name) return;
    if (name.includes('.')) {
      judgeReferencePath(
        (rule, p, message, hint) => push(rule, p, message, hint),
        pageObject, pageDefs, defs, name, path,
      );
      return;
    }
    if (!hasField(pageDefs, name)) {
      push(PAGE_METRICS_FIELD_UNKNOWN, path, `"${name}" is not a field on object "${pageObject}".`,
        `Name a field of "${pageObject}": ${suggestName(name, pageDefs!.keys())}`);
    }
  };

  const judgeAggregate = (agg: AnyRec, path: string) => {
    const object = strName(agg.object);
    const fn = strName(agg.aggregate);
    const field = strName(agg.field);
    if (fn && fn !== 'count' && !field) {
      push(PAGE_METRICS_AGGREGATE_FIELD_REQUIRED, path, `\`${fn}\` aggregates a field, and this tile names none.`,
        'Add `field`: the field to aggregate. Only `count` needs none.');
    }
    const objDefs = object ? defs.get(object) : undefined;
    if (object && !objDefs) {
      // A dependency package's or platform object: declared elsewhere, so unknowable here.
      if (providedElsewhere.has(object) || isPlatformProvidedObjectName(object)) return;
      push(PAGE_METRICS_OBJECT_UNKNOWN, `${path}.object`, `Object "${object}" is not declared in this stack.`,
        'Name an object this stack or a package it depends on declares.');
      return;
    }
    if (!objDefs) return;
    if (field && !hasField(objDefs, field)) {
      push(PAGE_METRICS_FIELD_UNKNOWN, `${path}.field`, `"${field}" is not a field on object "${object}".`,
        `Name a field of "${object}": ${suggestName(field, objDefs.keys())}`);
    }
    if (Array.isArray(agg.filter)) {
      (agg.filter as unknown[]).forEach((rule, i) => {
        const rules = isRec(rule) && Array.isArray(rule.or) ? (rule.or as unknown[]) : [rule];
        for (const r of rules) {
          const f = isRec(r) ? strName(r.field) : undefined;
          if (f && !f.includes('.') && !hasField(objDefs, f)) {
            push(PAGE_METRICS_FIELD_UNKNOWN, `${path}.filter[${i}]`, `"${f}" is not a field on object "${object}".`,
              `Name a field of "${object}": ${suggestName(f, objDefs.keys())}`);
          }
        }
      });
    }
    const rel = strName(agg.relationshipField);
    const valueField = strName(agg.relationshipValueField);
    // The object the child's reference must point at: the page object, or the parent field's target.
    let expected = pageObject;
    if (valueField) {
      const parentDef = pageDefs?.get(valueField);
      if (pageDefs && !hasField(pageDefs, valueField)) {
        push(PAGE_METRICS_FIELD_UNKNOWN, `${path}.relationshipValueField`, `"${valueField}" is not a field on object "${pageObject}".`,
          `Name a field of "${pageObject}": ${suggestName(valueField, pageDefs.keys())}`);
        return;
      }
      const parentType = parentDef ? strName(parentDef.type) : undefined;
      expected = parentType && METRICS_REFERENCE_TYPES.has(parentType)
        ? (parentType === 'user' ? (strName(parentDef!.reference) ?? 'sys_user') : strName(parentDef!.reference))
        : undefined; // a plain value (a code): nothing to compare by target
      if (!expected) return;
    }
    if (rel) {
      const relDef = objDefs.get(rel);
      const relType = relDef ? strName(relDef.type) : undefined;
      const target = relDef && relType && METRICS_REFERENCE_TYPES.has(relType)
        ? (relType === 'user' ? (strName(relDef.reference) ?? 'sys_user') : strName(relDef.reference))
        : undefined;
      if (!relDef || !target || (expected && target !== expected)) {
        push(
          PAGE_METRICS_RELATIONSHIP_INVALID,
          `${path}.relationshipField`,
          !relDef
            ? `"${rel}" is not a field on object "${object}".`
            : !target
              ? `"${rel}" on object "${object}" is not a reference field.`
              : `"${rel}" on object "${object}" references "${target}", not "${expected}".`,
          `\`relationshipField\` must be a reference on "${object}" to "${expected}"${valueField ? ` (the target of "${valueField}")` : ' (this record\'s object)'}.`,
        );
      }
    }
  };

  tiles.forEach((tile, ti) => {
    if (!isRec(tile) || !isRec(tile.value)) return;
    const v = tile.value;
    const tp = `${base}.tiles[${ti}].value`;
    if (typeof v.field === 'string' && v.aggregate === undefined) judgeRecordField(v.field, `${tp}.field`);
    else if (typeof v.aggregate === 'string') judgeAggregate(v, tp);
    else if (isRec(v.daysSince)) {
      if (typeof v.daysSince.aggregate === 'string') judgeAggregate(v.daysSince, `${tp}.daysSince`);
      else judgeRecordField(strName(v.daysSince.field), `${tp}.daysSince.field`);
    }
  });
  return findings;
}

/**
 * [ADR-0168 D1, D1b] Judge the field items of one `record:details` block: every
 * dotted name against the one-hop rule, and every entry object's span keys.
 * Runs on unvalidated props, so a non-object / non-string item is skipped.
 */
export function checkRecordDetailsEntries(
  props: AnyRec,
  base: string,
  objectName: string | undefined,
  defs: ReadonlyMap<string, ReadonlyMap<string, AnyRec>>,
  where: string,
  // [ADR-0168 D8] object name -> the field names its validation rules name. Absent
  // means the caller did not build the index; the `requiredWhen` agreement then
  // goes unasked rather than being guessed.
  validationFields?: ReadonlyMap<string, ReadonlySet<string>>,
  // [ADR-0168 D10] object name -> its declared `nameField` (the title field a
  // profile may draw for the page's own record).
  nameFields?: ReadonlyMap<string, string>,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  const push = (rule: string, path: string, message: string, hint: string, severity: PageFieldSeverity = 'error') =>
    findings.push({ severity, rule, where, path, message, hint });
  const boundDefs = objectName ? defs.get(objectName) : undefined;

  const judgePath = (name: string, path: string, shown: string = name) =>
    judgeReferencePath(push, objectName, boundDefs, defs, name, path, shown);

  // [ADR-0168 D8] A page predicate reads `record.<reference>.<field>` one hop through
  // an expanded reference. Judge every such read in a predicate's source: more hops,
  // a missing segment and a multi-value reference are refused by name; an own column
  // (`record.status`) and a prefix that is not a reference are not paths.
  const predicateSource = (v: unknown): string | undefined =>
    typeof v === 'string' ? v : isRec(v) && typeof v.source === 'string' ? v.source : undefined;
  const judgePredicate = (value: unknown, path: string) => {
    const source = predicateSource(value);
    if (!source) return;
    for (const m of source.matchAll(/\brecord\.([A-Za-z_]\w*)\.([A-Za-z_]\w*)((?:\.[A-Za-z_]\w*)*)/g)) {
      const [whole, reference] = m;
      const refDef = boundDefs?.get(reference);
      const refType = refDef ? strName(refDef.type) : undefined;
      // A declared non-reference prefix (an address, a json column) may hold a
      // nested value: not this rule's to judge.
      if (refDef && refType !== undefined && !PATH_REFERENCE_TYPES.has(refType)) continue;
      judgePath(whole.slice('record.'.length), path, whole);
    }
  };

  // [ADR-0168 D10] A compact profile draws a single-value reference or the
  // object's title field; `subtitleFields` are plain field names of the profiled
  // object and only mean something beside `display: 'profile'`.
  const judgeProfileEntry = (item: AnyRec, name: string | undefined, itemPath: string) => {
    const subtitles = Array.isArray(item.subtitleFields) ? item.subtitleFields : undefined;
    const isProfile = item.display === 'profile';
    if (!isProfile) {
      if (subtitles && subtitles.length > 0) {
        push(
          PAGE_DETAILS_SUBTITLE_INVALID,
          `${itemPath}.subtitleFields`,
          `the entry for "${name ?? '?'}" declares \`subtitleFields\` without \`display: 'profile'\`, so nothing draws them.`,
          "Add `display: 'profile'` to the entry, or delete `subtitleFields`.",
        );
      }
      return;
    }
    if (!name) return;
    if (name.includes('.')) {
      push(
        PAGE_DETAILS_PROFILE_INVALID,
        `${itemPath}.display`,
        `\`display: 'profile'\` on "${name}": a profile draws a reference field or the title field, not a reference path.`,
        'Name the reference field itself (for example `contact`), and list the target\'s fields in `subtitleFields`.',
      );
      return;
    }
    const def = boundDefs?.get(name);
    const type = def ? strName(def.type) : undefined;
    const isRef = type !== undefined && PATH_REFERENCE_TYPES.has(type);
    const isTitle = !!objectName && nameFields?.get(objectName) === name;
    let profiled: string | undefined;
    if (isRef && def?.multiple === true) {
      push(
        PAGE_DETAILS_PROFILE_INVALID,
        `${itemPath}.display`,
        `\`display: 'profile'\` on "${name}", a multi-value ${type} field: a profile draws one record.`,
        'Use a single-value reference, or leave the field as an ordinary entry.',
      );
      return;
    }
    if (isRef) {
      profiled = type === 'user' ? (strName(def?.reference) ?? 'sys_user') : strName(def?.reference);
    } else if (isTitle) {
      profiled = objectName;
    } else if (def && objectName && nameFields?.has(objectName)) {
      push(
        PAGE_DETAILS_PROFILE_INVALID,
        `${itemPath}.display`,
        `\`display: 'profile'\` on "${name}" of object "${objectName}": it is neither a single-value reference (lookup, master_detail, user) nor the object's title field ("${nameFields.get(objectName)}").`,
        'Put `display: \'profile\'` on a reference field, or on the title field for the record\'s own profile.',
      );
      return;
    }
    if (!subtitles) return;
    const targetDefs = profiled ? defs.get(profiled) : undefined;
    for (let i = 0; i < subtitles.length; i++) {
      const sub = subtitles[i];
      if (typeof sub !== 'string') continue;
      const where2 = `${itemPath}.subtitleFields[${i}]`;
      if (sub.includes('.')) {
        push(
          PAGE_DETAILS_SUBTITLE_INVALID,
          where2,
          `subtitle field "${sub}" is a path: a profile's subtitle fields are plain field names of the profiled object.`,
          'Name a field of the profiled object itself; a second hop is not read.',
        );
      } else if (targetDefs && !targetDefs.has(sub)) {
        push(
          PAGE_DETAILS_SUBTITLE_INVALID,
          where2,
          `subtitle field "${sub}" is not a field of object "${profiled}".`,
          `Name a field that "${profiled}" declares.`,
        );
      }
    }
  };

  const sections = Array.isArray(props.sections) ? (props.sections as unknown[]) : [];
  for (let si = 0; si < sections.length; si++) {
    const section = sections[si];
    if (isRec(section)) judgePredicate(section.visibleWhen, `${base}.sections[${si}].visibleWhen`);
    if (!isRec(section) || !Array.isArray(section.fields)) continue;
    for (let fi = 0; fi < section.fields.length; fi++) {
      const item = section.fields[fi];
      const itemPath = `${base}.sections[${si}].fields[${fi}]`;
      if (typeof item === 'string') {
        if (item.includes('.')) judgePath(item, itemPath);
        continue;
      }
      if (!isRec(item)) continue;
      const name = strName(item.field);
      if (name && name.includes('.')) judgePath(name, `${itemPath}.field`);
      for (const key of ['visibleWhen', 'readonlyWhen', 'requiredWhen'] as const) {
        judgePredicate(item[key], `${itemPath}.${key}`);
      }
      // [ADR-0168 D8] The page's `requiredWhen` is a courtesy; the object enforces.
      if (item.requiredWhen != null && name && !name.includes('.') && boundDefs && validationFields) {
        const def = boundDefs.get(name);
        const enforced =
          !def || def.required === true || def.requiredWhen != null || (objectName ? validationFields.get(objectName)?.has(name) : false);
        if (!enforced) {
          push(
            PAGE_DETAILS_REQUIRED_WHEN_UNENFORCED,
            `${itemPath}.requiredWhen`,
            `the entry for "${name}" declares \`requiredWhen\`, but object "${objectName}" declares no \`requiredWhen\`, no \`required\` and no validation rule for "${name}": the page marks the field and refuses the client save, and the server accepts the write.`,
            `Declare the same condition on the object (\`${name}.requiredWhen\` or a validation rule naming "${name}"), so the server enforces what the page asks.`,
            'warning',
          );
        }
      }
      judgeProfileEntry(item, name, itemPath);
      if (item.colSpan !== undefined && item.span !== undefined) {
        push(
          PAGE_DETAILS_ENTRY_SPAN_CONFLICT,
          itemPath,
          `the entry for "${name ?? '?'}" declares both \`colSpan\` and \`span\`, which say the same thing two ways.`,
          "Keep one: `colSpan: 2` for an absolute span, or `span: 'full'` for every column.",
        );
      }
    }
  }
  return findings;
}

/**
 * [ADR-0168 D9] A `page:card` whose ONLY child is a card-face `record:details`
 * draws two frames round one panel. `presentation: 'flat'` is the frameless face
 * and is fine. Returns the finding, or `null`.
 */
export function checkDetailsCardInCard(
  props: AnyRec,
  base: string,
  where: string,
): PageFieldFinding | null {
  const children = Array.isArray(props.children) ? props.children : [];
  if (children.length !== 1) return null;
  const only = children[0];
  if (!isRec(only) || only.type !== 'record:details') return null;
  const inner = isRec(only.properties) ? only.properties : {};
  if (inner.presentation === 'flat') return null;
  return {
    severity: 'warning',
    rule: PAGE_DETAILS_CARD_IN_CARD,
    where,
    path: `${base}.children[0]`,
    message:
      'this `page:card` holds one card-face `record:details`, so the page draws two frames round one panel ' +
      '(the card, and the details block\'s own card).',
    hint:
      'Drop the `page:card`, move its `visibleWhen` onto the `record:details` node, and use the section heading as ' +
      'the title; or set `presentation: \'flat\'` on the `record:details`.',
  };
}

export function validatePageFieldBindings(stack: AnyRec): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  // object name → its field names. Built with `recordsOf` so BOTH `fields`
  // shapes (array of `{name}` and name-keyed map) resolve. [#30383] Over the
  // objects as served, every `objectExtensions` field folded in, as the graph
  // below: a binding naming a field a sibling package adds is served.
  const served = { objects: objectsAsServed(stack).objects };
  const objectFields = indexObjectFields(served);
  // [#8340] The provenance index alongside the existence one — same keying,
  // asked on the path where the existence check stays silent.
  const unprovisionedAnchors = indexUnprovisionedAnchors(stack);
  // [#13855] object name → its declared field-group keys, for `section.group`.
  const objectFieldGroups = indexObjectFieldGroups(stack);
  // [#23013] Field DEFINITIONS (type, `multiple`), for the one question a
  // name index cannot answer: is a counted field multi-valued?
  const objectGraph = indexObjectGraph(served);
  // [ADR-0160 D5] Raw field definitions, for the keyed `record:path` rules.
  const fieldDefs = indexFieldDefs(served);
  // [ADR-0168 D8] object -> the fields its validation rules name (`fields[]` or `field`).
  const validationFields = new Map<string, Set<string>>();
  for (const obj of recordsOf(served.objects)) {
    const name = strName(obj?.name);
    if (!name || !Array.isArray(obj.validations)) continue;
    const named = new Set<string>();
    for (const rule of obj.validations as unknown[]) {
      if (!isRec(rule)) continue;
      if (typeof rule.field === 'string') named.add(rule.field);
      if (Array.isArray(rule.fields)) for (const f of rule.fields) if (typeof f === 'string') named.add(f);
    }
    validationFields.set(name, named);
  }

  // [ADR-0168 D10] object -> its declared title field.
  const nameFields = new Map<string, string>();
  for (const obj of recordsOf(served.objects)) {
    const name = strName(obj?.name);
    const declared = strName(obj?.nameField) ?? strName(obj?.displayNameField);
    if (name && declared) nameFields.set(name, declared);
  }

  // [FC-FORK-FIX3] Objects the artifact's other (dependency) packages provide.
  const providedElsewhere = new Set(artifactProvidedObjectNames(stack));

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!page || typeof page !== 'object') continue;
    const pageName = strName(page.name) ?? `#${pi}`;

    // [ADR-0168 D6] asideDefaultOpen needs a profile-rail page that places an aside.
    if (page.asideDefaultOpen === true) {
      const hasAside = recordsOf(page.regions).some(
        (r) => typeof r?.name === 'string' && r.name.toLowerCase() === 'aside' && Array.isArray(r.components) && r.components.length > 0,
      );
      const template = strName(page.template);
      if (template !== 'profile-rail' || !hasAside) {
        findings.push({
          severity: 'error',
          rule: PAGE_ASIDE_DEFAULT_OPEN_WITHOUT_ASIDE,
          where: `page "${pageName}"`,
          path: 'asideDefaultOpen',
          message: template !== 'profile-rail'
            ? `\`asideDefaultOpen\` opens the aside of a \`profile-rail\` page, and this page's template is "${template ?? 'default'}".`
            : '`asideDefaultOpen` opens the first tab of the page\'s `aside`, and this `profile-rail` page places no `aside` region with components.',
          hint: 'Add an `aside` region holding a `page:tabs` to a `profile-rail` page, or delete `asideDefaultOpen`.',
        });
      }
    }

    const checkRefs = (refs: readonly FieldRef[], objectName: string | undefined, where: string) => {
      findings.push(
        ...checkFieldRefs(refs, objectName, objectFields, where, 'skipped', unprovisionedAnchors),
      );
    };

    for (const { component, path, objectName, inheritedObject } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = strName(component.type);
      const props = isRec(component.properties) ? component.properties : undefined;
      if (!type || !props) continue;
      const where = `page "${pageName}" · ${type}`;
      const base = `${path}.properties`;

      if (type === RELATED_LIST_TYPE) {
        // [#23207] A related list carries TWO object bindings, and each batch
        // is judged against its own. The node-level `dataSource` is the CHILD
        // rows (its published meaning: the renderer maps `dataSource.object`
        // onto `objectName`), so it binds the child-side refs and never the
        // parent; without it, `properties.objectName` names the child.
        const split = relatedListFieldRefs(props, base);
        const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
        // [#30093] The list's `sort` is a stored page sort, judged by
        // `validateSortableFields` at the list door's grade (see
        // {@link isPageSortRef}); every other child-side ref stays here.
        checkRefs(
          split.related.filter((ref) => !isPageSortRef(ref, base)),
          strName(dataSource?.object) ?? split.relatedObject,
          where,
        );
        // `relationshipValueField` names a field on the PARENT — the record the
        // list hangs off, never its own child `dataSource`. The parent is the
        // list's own `parentDataSource.object` when it declares one (ruling B on
        // objectui#12296, the parent binding #23134 added), else the object the
        // list INHERITS: its container's binding, else the page object.
        const parentDataSource = isRec(props.parentDataSource) ? props.parentDataSource : undefined;
        checkRefs(split.parent, strName(parentDataSource?.object) ?? inheritedObject, where);
        // The add-picker resolves against its own object.
        checkRefs(split.picker, split.pickerObject, where);
        // [ADR-0168 D3] A column may be a one-hop path, resolved on the child object.
        findings.push(
          ...checkRelatedListColumnPaths(props, base, strName(dataSource?.object) ?? split.relatedObject, fieldDefs, where),
        );
        continue;
      }

      // [ADR-0168 D5] A metrics block: record pages only; its objects, fields and ties exist.
      if (type === 'record:metrics') {
        findings.push(...checkRecordMetrics(props, base, strName(page.type), objectName, fieldDefs, where, providedElsewhere));
        continue;
      }

      // [ADR-0168 D9] Two frames round one panel.
      if (type === 'page:card') {
        const cardInCard = checkDetailsCardInCard(props, base, where);
        if (cardInCard) findings.push(cardInCard);
      }

      const refs = componentFieldRefs(type, props, base);
      if (!refs) continue; // unregistered / non-field component — skip silently
      checkRefs(refs, objectName, where);

      // [ADR-0168 D1, D1b] One-hop reference paths and entry spans.
      if (type === 'record:details') {
        findings.push(...checkRecordDetailsEntries(props, base, objectName, fieldDefs, where, validationFields, nameFields));
      }

      // [ADR-0160 D5] A path's stage declarations, judged against the bound object.
      if (type === 'record:path') {
        findings.push(...checkRecordPathStages(props, base, objectName, fieldDefs, where));
      }

      // [#13855] The other question a section can raise: not "is this field
      // real?" but "is this GROUP real?". Same walk, same object binding.
      findings.push(
        ...checkSectionGroupRefs(
          componentSectionGroupRefs(type, props, base) ?? [],
          objectName,
          objectFieldGroups,
          where,
          PAGE_SECTION_GROUP_UNKNOWN,
        ),
      );

      // [#23013] The third question, about the field a section heading
      // COUNTS: does it exist (the shared existence core, `counted`, which
      // gates), and once it does, is it multi-valued?
      const countRefs = componentSectionCountRefs(type, props, base) ?? [];
      if (countRefs.length > 0) {
        findings.push(
          ...checkFieldRefs(countRefs, objectName, objectFields, where, 'counted', unprovisionedAnchors),
          ...checkSectionCountRefs(countRefs, objectName, objectGraph, where),
        );
      }
    }

    // ── interfaceConfig (list pages) ──
    // Bound by `interfaceConfig.source`, falling back to the page's object.
    const cfg = isRec(page.interfaceConfig) ? page.interfaceConfig : undefined;
    if (cfg) {
      const cfgObject = strName(cfg.source) ?? strName(page.object);
      const base = `pages[${pi}].interfaceConfig`;
      // [#30093] `cfg.sort` is a stored page sort: `validateSortableFields`
      // judges it, at the list door's grade.
      const refs: FieldRef[] = [
        ...fieldRefsFrom(cfg.columns, `${base}.columns`),
        ...filterFieldRefs(cfg.filterBy, `${base}.filterBy`),
      ];
      const userFilters = isRec(cfg.userFilters) ? cfg.userFilters : undefined;
      if (userFilters) {
        refs.push(...fieldRefsFrom(userFilters.fields, `${base}.userFilters.fields`));
      }
      checkRefs(refs, cfgObject, `page "${pageName}" · interfaceConfig`);
    }
  }

  return findings;
}
