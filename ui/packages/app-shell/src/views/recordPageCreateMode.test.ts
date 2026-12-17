/**
 * ADR-0158 D4.2 — the create-mode page leaves out every block that needs a
 * saved id, and every container that held only such blocks. A block it leaves
 * in is drawn exactly as authored (identity preserved).
 */
import { describe, it, expect } from 'vitest';
import { pruneRecordPageForCreate, RECORD_ID_BOUND_BLOCKS } from './recordPageCreateMode';

const details = { type: 'record:details', properties: { columns: 2 } };
const highlights = { type: 'record:highlights', properties: { fields: ['name'] } };

describe('pruneRecordPageForCreate', () => {
  it('leaves out each id-bound block type, keeps the editable ones', () => {
    for (const type of RECORD_ID_BOUND_BLOCKS) {
      const page = { type: 'record', regions: [{ name: 'main', components: [details, { type }] }] };
      const out = pruneRecordPageForCreate(page) as any;
      expect(out.regions[0].components).toEqual([details]);
    }
  });

  it('the set is the blocks that read or write by the record id', () => {
    expect([...RECORD_ID_BOUND_BLOCKS].sort()).toEqual([
      'record:activity', 'record:approval_decision', 'record:approvals', 'record:attachments', 'record:chatter',
      'record:discussion', 'record:history', 'record:line_items', 'record:list', 'record:metrics', 'record:path', 'record:quick_actions',
      'record:reference_rail', 'record:related_list',
    ]);
  });

  it('a container that held only id-bound blocks is left out with them', () => {
    const page = {
      type: 'record',
      regions: [{
        name: 'main',
        components: [
          highlights,
          { type: 'page:tabs', properties: { tabs: [
            { label: 'Info', children: [details] },
            { label: 'Related', children: [{ type: 'record:related_list' }, { type: 'record:activity' }] },
          ] } },
        ],
      }],
    };
    const out = pruneRecordPageForCreate(page) as any;
    const tabs = out.regions[0].components[1].properties.tabs;
    expect(tabs.map((t: any) => t.label)).toEqual(['Info']);
  });

  it('a region left empty by the prune is left out', () => {
    const page = { type: 'record', regions: [
      { name: 'main', components: [details] },
      { name: 'sidebar', components: [{ type: 'record:related_list' }] },
    ] };
    expect((pruneRecordPageForCreate(page) as any).regions.map((r: any) => r.name)).toEqual(['main']);
  });

  it('control: a region authored empty stays (nothing was pruned from it)', () => {
    const page = { type: 'record', regions: [{ name: 'main', components: [details] }, { name: 'footer', components: [] }] };
    expect((pruneRecordPageForCreate(page) as any).regions.map((r: any) => r.name)).toEqual(['main', 'footer']);
  });

  it('is identity-preserving when there is nothing to leave out', () => {
    const page = { type: 'record', regions: [{ name: 'main', components: [highlights, details] }] };
    expect(pruneRecordPageForCreate(page)).toBe(page);
  });

  it('does not mutate its input', () => {
    const page = { type: 'record', regions: [{ name: 'main', components: [details, { type: 'record:related_list' }] }] };
    const before = JSON.stringify(page);
    pruneRecordPageForCreate(page);
    expect(JSON.stringify(page)).toBe(before);
  });

  it('a page of nothing but id-bound blocks is drawn empty, not as it was', () => {
    const page = { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:related_list' }] }] };
    expect(pruneRecordPageForCreate(page)).toEqual({ type: 'record', regions: [] });
  });
});
