/**
 * ADR-0160 S2 — a keyed board authored as view metadata (`kanban.lanes`,
 * `laneKey`, `laneColors`) reaches `ListView`'s kanban block unchanged.
 */
import { describe, it, expect } from 'vitest';
import { kanbanViewOptions } from '../views/objectViewOptions';

describe('kanbanViewOptions — keyed lanes (ADR-0160)', () => {
  const lanes = ['a', 'b'];
  const laneColors = { a: 'red' };
  it('passes lanes, laneKey and laneColors through', () => {
    const out = kanbanViewOptions(
      { kanban: { groupByField: 'stage', lanes, laneKey: 'code', laneColors } },
      {},
    );
    expect(out.lanes).toEqual(lanes);
    expect(out.laneKey).toBe('code');
    expect(out.laneColors).toEqual(laneColors);
  });
  it('omits them when not authored', () => {
    const out = kanbanViewOptions({ kanban: { groupByField: 'stage' } }, {});
    expect('lanes' in out).toBe(false);
    expect('laneKey' in out).toBe(false);
    expect('laneColors' in out).toBe(false);
  });
});
