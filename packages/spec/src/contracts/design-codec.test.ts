// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { DESIGN_CODEC_SERVICE, type IDesignCodec, type IDesignCodecRegistry, type DesignCodecEvaluateResult } from './design-codec.js';

// A toy codec: proves the contract is implementable by a package with its own helper vocabulary, using nothing but the exported types.
const toy: IDesignCodec = {
  packageId: 'fixture.pkg',
  metadataTypes: ['page'],
  typings: () => ({ files: { 'file:///toy.d.ts': 'export declare function row(name: string, fields: string[]): unknown;' } }),
  locate: (_t, name) => (name === 'p1' ? { path: 'src/p1.page.ts', text: "row('a', ['x'])", anchors: [{ id: 'a', kind: 'row', line: 1 }] } : null),
  evaluate: (_t, _n, text): DesignCodecEvaluateResult => (text.includes('!!') ? { diagnostics: [{ message: 'bad', start: 0, end: 2, line: 1, column: 1 }] } : { body: { rows: [] } }),
  applyPatch: (_t, _n, _b, _a) => ({ text: 'x', applied: ['remove field'], refused: [{ kind: 'computed', reason: 'built by map', path: 'src/p1.page.ts', line: 3 }] }),
  write: () => ({ path: 'src/p1.page.ts' }),
};

describe('design-codec contract (ADR-0157)', () => {
  it('names its kernel service', () => {
    expect(DESIGN_CODEC_SERVICE).toBe('design-codec');
  });
  it('is implementable with the exported types alone', async () => {
    expect((await toy.locate('page', 'p1'))?.anchors[0].kind).toBe('row');
    expect(await toy.locate('page', 'other')).toBeNull();
    expect('diagnostics' in (await toy.evaluate('page', 'p1', '!!'))).toBe(true);
    expect('body' in (await toy.evaluate('page', 'p1', 'ok'))).toBe(true);
    const r = await toy.applyPatch('page', 'p1', {}, {});
    expect(r.refused[0]).toEqual({ kind: 'computed', reason: 'built by map', path: 'src/p1.page.ts', line: 3 });
  });
  it('the registry type is the lookup the doors need', () => {
    const reg: IDesignCodecRegistry = { register: () => () => undefined, resolve: () => toy, forPackage: () => toy, list: () => [toy] };
    expect(reg.resolve('fixture.pkg', 'page')).toBe(toy);
  });
});
