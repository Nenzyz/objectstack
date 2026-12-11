/**
 * The client half of create mode's required check (ADR-0158 D4.3).
 *
 * It judges only a field the page DRAWS and the user can FILL, which is the
 * rule the object form follows. Everything it cannot judge is left to the
 * server, whose `VALIDATION_FAILED` refusal is the backstop: a field the page
 * does not draw (a hook or sequence fills it), one with `visibleWhen`, a
 * `hidden` or `readonly` one, a stored-expression or `formula` / `summary` /
 * `autonumber` field, a server-resolved default (`NOW()`, CEL), and a boolean
 * (seeded `false`, so a required one is always satisfied).
 */
import { isMissingForRequired } from '@object-ui/core';
import { isRequiredInForm } from '@object-ui/plugin-form/core';

/** Field types the engine computes; the user never fills them. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/** A field name out of a `fields[]` entry: a string, or `{ name }` / `{ field }`. */
function nameOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const e = entry as { name?: unknown; field?: unknown };
    if (typeof e.name === 'string') return e.name;
    if (typeof e.field === 'string') return e.field;
  }
  return undefined;
}

/**
 * The field names an authored page draws through `record:details` and
 * `record:highlights`, at any depth, or `'all'` when its details block names no
 * field (it then draws the object's default layout).
 */
export function drawnFieldNames(page: unknown): Set<string> | 'all' {
  const names = new Set<string>();
  let detailsNamesNone = false;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, any>;
    const props = (n.properties && typeof n.properties === 'object' ? n.properties : {}) as Record<string, any>;
    if (n.type === 'record:highlights') {
      for (const f of Array.isArray(props.fields) ? props.fields : []) { const x = nameOf(f); if (x) names.add(x); }
    } else if (n.type === 'record:details') {
      let named = false;
      for (const f of Array.isArray(props.fields) ? props.fields : []) { const x = nameOf(f); if (x) { names.add(x); named = true; } }
      for (const s of Array.isArray(props.sections) ? props.sections : []) {
        for (const f of Array.isArray(s?.fields) ? s.fields : []) { const x = nameOf(f); if (x) { names.add(x); named = true; } }
      }
      if (!named) detailsNamesNone = true;
    }
    for (const child of Object.values(n)) walk(child);
  };
  walk(page);
  return detailsNamesNone ? 'all' : names;
}

export function requiredFieldErrors(opts: {
  objectDef: { fields?: Record<string, any> } | null | undefined;
  draft: Record<string, unknown>;
  drawn: ReadonlySet<string> | 'all';
  message: (fieldLabel: string) => string;
}): Record<string, string> | null {
  const errors: Record<string, string> = {};
  for (const [name, field] of Object.entries(opts.objectDef?.fields ?? {})) {
    if (opts.drawn !== 'all' && !opts.drawn.has(name)) continue;
    if (!isRequiredInForm(field, true)) continue;
    if (field.hidden || field.readonly || field.readOnly || field.visibleWhen || field.expression) continue;
    if (field.type === 'boolean' || COMPUTED_TYPES.has(field.type)) continue;
    if (isMissingForRequired(opts.draft[name])) errors[name] = opts.message(field.label ?? name);
  }
  return Object.keys(errors).length > 0 ? errors : null;
}
