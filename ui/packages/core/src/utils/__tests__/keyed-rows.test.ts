import { describe, it, expect, vi } from 'vitest';
import { referenceIdOf, resolveKeyedRows } from '../keyed-rows';

const rows = [
  { id: 'a1', code: 'new', name: 'New' },
  { id: 'a2', code: 'won', name: 'Closed won' },
  { id: 'a9', code: 'legacy', name: 'Legacy' },
];
const ds = () => ({
  find: vi.fn(async (_o: string, p: any) => {
    const branches = p.$filter.$or ?? [p.$filter];
    return { data: rows.filter((r) => branches.some((b: any) => (b.code ? b.code.$in.includes(r.code) : b.id === r.id))) };
  }),
  getObjectSchema: vi.fn(async () => ({ name: 'stage', nameField: 'name', fields: { name: { type: 'text' } } })),
});

describe('resolveKeyedRows (ADR-0160 D1)', () => {
  it('resolves keys to rows and the current row in one read', async () => {
    const d = ds();
    const r = await resolveKeyedRows(d, { object: 'stage', keyField: 'code', keys: ['new', 'won', 'ghost'], currentId: 'a9' });
    expect(d.find).toHaveBeenCalledTimes(1);
    expect([...r.byKey.keys()]).toEqual(['new', 'won']);
    expect(r.byKey.get('new')).toMatchObject({ id: 'a1', key: 'new', name: 'New' });
    expect(r.current).toMatchObject({ id: 'a9', name: 'Legacy' });
  });

  it('concurrent identical requests share one read; a later one reads again', async () => {
    const d = ds();
    const req = { object: 'stage', keyField: 'code', keys: ['new'] };
    await Promise.all([resolveKeyedRows(d, req), resolveKeyedRows(d, req)]);
    expect(d.find).toHaveBeenCalledTimes(1);
    await resolveKeyedRows(d, req);
    expect(d.find).toHaveBeenCalledTimes(2);
  });

  it('a refused read rejects (the caller draws the placeholder)', async () => {
    const d = { find: vi.fn(async () => { throw new Error('403'); }) };
    await expect(resolveKeyedRows(d, { object: 's', keyField: 'code', keys: ['a'] })).rejects.toThrow('403');
  });

  it('referenceIdOf reads a raw or an expanded reference', () => {
    expect(referenceIdOf('x')).toBe('x');
    expect(referenceIdOf({ id: 'y', name: 'Y' })).toBe('y');
    expect(referenceIdOf(null)).toBeUndefined();
    expect(referenceIdOf('')).toBeUndefined();
  });
});
