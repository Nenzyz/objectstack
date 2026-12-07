import { describe, it, expect } from 'vitest';
import { getRecordDisplayName } from '../record-title';

describe('getRecordDisplayName — identifier promotion before the id floor', () => {
  it.each([
    [{ id: 'x1', name: '', contract_number: 'CTR-0004' }, 'CTR-0004'],
    [{ id: 'x1', name: '  ', order_number: 'SO-7' }, 'SO-7'],
    [{ id: 'x1', number: 12 }, '12'],
    [{ id: 'x1', code: 'ABC' }, 'ABC'],
    [{ id: 'x1', name: 'Acme', code: 'ABC' }, 'Acme'],
    [{ id: 'x1', name: '' }, 'Record #x1'],
  ])('%j -> %s', (record, expected) => {
    expect(getRecordDisplayName({ name: 'o' }, record)).toBe(expected);
  });
});
