/**
 * The record page as create mode draws it (ADR-0158 D4.2).
 *
 * A record page is blocks laid over a SAVED record. In create mode there is no
 * record id yet, so a block that reads or writes by that id has nothing to
 * ask: its related rows, its feed, its files and approvals, a stage press, a
 * quick action. Those blocks are left out of the drawn page, and a container
 * (a tab, a section, a region) that held only such blocks is left out with
 * them, so no empty tab or heading is drawn. The blocks that edit the record
 * (`record:details`, `record:highlights`) and the ones that only read its
 * fields (`record:alert`) stay as authored.
 *
 * The prune is the same shape as `pruneUnregisteredRecordPageObjects`:
 * identity-preserving (a page with nothing to leave out is returned itself),
 * and the input is never mutated.
 */

/** Record blocks that read or write by the record id, and so cannot be drawn before the insert. */
export const RECORD_ID_BOUND_BLOCKS: ReadonlySet<string> = new Set([
  'record:activity',
  'record:approval_decision',
  'record:approvals',
  'record:attachments',
  'record:chatter',
  'record:discussion',
  'record:history',
  'record:line_items',
  'record:list',
  // ADR-0168 D5: its field tiles read the saved record and its aggregate tiles ask by the record id.
  'record:metrics',
  'record:path',
  'record:quick_actions',
  'record:reference_rail',
  'record:related_list',
]);

/** Keys under which a layout node holds its child nodes. */
const CHILD_KEYS = ['regions', 'components', 'children', 'tabs', 'sections', 'items'] as const;

const DROP = Symbol('drop');

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function prune(node: unknown): unknown {
  if (Array.isArray(node)) {
    let changed = false;
    const out: unknown[] = [];
    for (const item of node) {
      const next = prune(item);
      if (next !== item) changed = true;
      if (next !== DROP) out.push(next);
    }
    return changed ? out : node;
  }
  if (!isRecord(node)) return node;
  if (typeof node.type === 'string' && RECORD_ID_BOUND_BLOCKS.has(node.type)) return DROP;
  let next: Record<string, unknown> = node;
  let emptiedByPrune = false;
  for (const [key, child] of Object.entries(node)) {
    if (key === 'type') continue;
    const pruned = prune(child);
    if (pruned === child) continue;
    if (next === node) next = { ...node };
    next[key] = pruned;
    if (
      (CHILD_KEYS as readonly string[]).includes(key)
      && Array.isArray(child) && child.length > 0
      && Array.isArray(pruned) && pruned.length === 0
    ) emptiedByPrune = true;
  }
  // `properties.tabs` and the like: a layout array one level down.
  if (isRecord(next.properties)) {
    const props = next.properties;
    for (const key of CHILD_KEYS) {
      const before = (node.properties as Record<string, unknown> | undefined)?.[key];
      if (Array.isArray(before) && before.length > 0 && Array.isArray(props[key]) && (props[key] as unknown[]).length === 0) {
        emptiedByPrune = true;
      }
    }
  }
  return emptiedByPrune && next !== node ? DROP : next;
}

/** The page with every id-bound block, and every container left empty by that, left out. */
export function pruneRecordPageForCreate<T>(page: T): T {
  const out = prune(page);
  // A page whose every block needs the id is drawn as an empty page, never as the page it was.
  if (out === DROP) return (isRecord(page) ? { ...page, regions: [] } : page) as T;
  return out as T;
}
