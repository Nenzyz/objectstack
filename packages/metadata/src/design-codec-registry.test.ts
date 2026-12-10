// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import type { IDesignCodec } from '@objectstack/spec/contracts';
import { createDesignCodecRegistry } from './design-codec-registry.js';

const codec = (packageId: string, types: string[]): IDesignCodec => ({
  packageId,
  metadataTypes: types,
  typings: () => ({ files: {} }),
  locate: () => null,
  evaluate: () => ({ body: {} }),
  applyPatch: (_t, _n, _b, _a) => ({ text: '', applied: [], refused: [] }),
  write: () => ({ path: 'x' }),
});

describe('design codec registry (ADR-0157)', () => {
  it('resolves by package id and metadata type', () => {
    const reg = createDesignCodecRegistry();
    const page = codec('pkg.a', ['page']);
    reg.register(page);
    expect(reg.resolve('pkg.a', 'page')).toBe(page);
    expect(reg.resolve('pkg.a', 'view')).toBeUndefined();
    expect(reg.resolve('pkg.b', 'page')).toBeUndefined();
    expect(reg.forPackage('pkg.a')).toBe(page);
    expect(reg.forPackage('pkg.b')).toBeUndefined();
  });
  it('two codecs of one package split the types; a clash is refused', () => {
    const reg = createDesignCodecRegistry();
    const page = codec('pkg.a', ['page']);
    const view = codec('pkg.a', ['view']);
    reg.register(page);
    reg.register(view);
    expect(reg.resolve('pkg.a', 'view')).toBe(view);
    expect(() => reg.register(codec('pkg.a', ['page', 'dashboard']))).toThrow(/pkg\.a.*page/);
    expect(reg.list()).toHaveLength(2);
  });
  it('unregister removes the codec', () => {
    const reg = createDesignCodecRegistry();
    const off = reg.register(codec('pkg.a', ['page']));
    off();
    expect(reg.resolve('pkg.a', 'page')).toBeUndefined();
    expect(reg.list()).toEqual([]);
  });
  it('refuses a codec with no package id or no types', () => {
    const reg = createDesignCodecRegistry();
    expect(() => reg.register(codec('', ['page']))).toThrow();
    expect(() => reg.register(codec('pkg.a', []))).toThrow();
  });
});
